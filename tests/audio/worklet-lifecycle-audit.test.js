import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioWorkletEngine } from '../../src/js/audio/worklet-engine.js';
import { assertModuleParam } from '../../src/js/rack/module-contract.js';
import { RackState } from '../../src/js/app/rack-state.js';
import { RackHost } from '../../src/js/app/rack-host.js';
import { normalizePatch } from '../../src/js/app/patch-format.js';
import { loadCorePlugin, pluginRegistry } from '../../src/js/rack/registry.js';
import { registerWorkletPlugin } from '../../src/js/audio/worklet/plugin-registry.js';
import { PatchDraftService } from '../../src/js/patch-script/draft-service.js';
import { PATCH_LIMITS } from '../../src/js/patches/limits.js';

let ProcessorClass;

async function loadProcessor() {
    if (ProcessorClass) return ProcessorClass;
    globalThis.sampleRate = 48000;
    globalThis.currentTime = 0;
    globalThis.AudioWorkletProcessor = class {
        constructor() {
            this.port = { postMessage: vi.fn(), onmessage: null };
        }
    };
    globalThis.registerProcessor = (_name, ctor) => { ProcessorClass = ctor; };
    await import('../../src/js/audio/worklet/processor.js');
    return ProcessorClass;
}

function createMockNode() {
    return {
        port: { postMessage: vi.fn(), onmessage: null, close: vi.fn() },
        onprocessorerror: null,
        connect: vi.fn(),
        disconnect: vi.fn()
    };
}

afterEach(() => {
    vi.useRealTimers();
});

describe('Batch 1: Worklet processor reliability & safety', () => {
    it('guards hasOnlyFiniteLeaves against cyclic objects without stack overflow', () => {
        const def = { id: 'cyclic-test', ui: { state: [{ param: 'data', default: {} }] } };
        const cyclic = {};
        cyclic.self = cyclic;
        expect(() => assertModuleParam(def, 'data', cyclic)).toThrow(/non-finite/i);
    });

    it('preserves live params and loop runtime state across runtime blockSize changes', async () => {
        const Processor = await loadProcessor();
        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: {
                revision: 1,
                plugins: { core: 1 },
                cables: [],
                modules: [
                    { id: 'osc', type: 'vco', pluginId: 'core', params: { coarse: 0.3 }, order: 0, rackOrder: 0 },
                    { id: 'looper', type: 'loop', pluginId: 'core', params: { level: 0.8 }, order: 1, rackOrder: 1 }
                ]
            }
        });
        processor.handleMessage({ type: 'param', moduleId: 'osc', param: 'coarse', value: 0.72, serial: 1 });
        // Populate loop buffer via capture/restore contract
        const loopDef = processor.modules.looper.def;
        const loopBuffer = new Array(64).fill(0);
        loopBuffer[0] = 0.42;
        loopDef.restoreRuntimeState(processor.modules.looper.instance, {
            hasLoop: true,
            loopLength: 64,
            recordHead: 64,
            playHead: 0,
            buffer: loopBuffer
        });

        // Render with a changed quantum size (256 instead of 128)
        processor.process([], [[new Float32Array(256), new Float32Array(256)]]);

        expect(processor.blockSize).toBe(256);
        expect(processor.modules.osc.instance.params.coarse).toBe(0.72);
        const afterLoop = loopDef.captureRuntimeState(processor.modules.looper.instance);
        expect(afterLoop.loopLength).toBe(64);
        expect(afterLoop.buffer[0]).toBeCloseTo(0.42, 5);
    });

    it('commits activateTopology atomically before invoking dispose/lifecycle hooks so errors never run disposed modules', async () => {
        const Processor = await loadProcessor();
        let disposed = false;
        let processAfterDispose = false;
        const def = {
            id: 'throwing-dispose',
            name: 'ThrowingDispose',
            hp: 4,
            color: 'module-color-one',
            category: 'utility',
            createDSP({ bufferSize = 128 } = {}) {
                return {
                    params: {},
                    inputs: {},
                    outputs: { out: new Float32Array(bufferSize) },
                    leds: {},
                    process() { if (disposed) processAfterDispose = true; },
                    reset() {},
                    dispose() {
                        disposed = true;
                        throw new Error('dispose boom');
                    }
                };
            },
            ui: { outputs: [{ id: 'out', label: 'Out', port: 'out', signal: 'audio' }] }
        };
        registerWorkletPlugin({
            id: 'audit-dispose-plugin',
            apiVersion: 1,
            patchVersion: 1,
            modules: new Map([[def.id, def]])
        });

        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: {
                revision: 1,
                plugins: { 'audit-dispose-plugin': 1 },
                cables: [],
                modules: [{ id: 'm1', type: 'throwing-dispose', pluginId: 'audit-dispose-plugin', params: {}, order: 0, rackOrder: 0 }]
            }
        });

        // Swap to empty topology: dispose throws, yet new topology MUST commit and m1 must NOT run again.
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: { revision: 2, plugins: {}, cables: [], modules: [] }
        });

        processor.process([], [[new Float32Array(128), new Float32Array(128)]]);
        expect(disposed).toBe(true);
        expect(processAfterDispose).toBe(false);
        expect(processor.modules.m1).toBeUndefined();
        expect(processor.port.postMessage).toHaveBeenCalledWith({ type: 'topology-active', revision: 2 });
    });

    it('handles shutdown message by disposing modules and returning false from process()', async () => {
        const Processor = await loadProcessor();
        const dispose = vi.fn();
        const def = {
            id: 'shutdown-spy',
            name: 'ShutdownSpy',
            hp: 4,
            color: 'module-color-one',
            category: 'utility',
            createDSP({ bufferSize = 128 } = {}) {
                return {
                    params: {},
                    inputs: {},
                    outputs: { out: new Float32Array(bufferSize) },
                    leds: {},
                    process() {},
                    reset() {},
                    dispose
                };
            },
            ui: { outputs: [{ id: 'out', label: 'Out', port: 'out', signal: 'audio' }] }
        };
        registerWorkletPlugin({
            id: 'audit-shutdown-plugin',
            apiVersion: 1,
            patchVersion: 1,
            modules: new Map([[def.id, def]])
        });

        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: {
                revision: 1,
                plugins: { 'audit-shutdown-plugin': 1 },
                cables: [],
                modules: [{ id: 'spy', type: 'shutdown-spy', pluginId: 'audit-shutdown-plugin', params: {}, order: 0, rackOrder: 0 }]
            }
        });
        processor.handleMessage({ type: 'shutdown' });
        expect(dispose).toHaveBeenCalledTimes(1);
        expect(processor.process([], [[new Float32Array(128), new Float32Array(128)]])).toBe(false);
    });

    it('does not double-boost mono output bus and tolerates null messages without throwing', async () => {
        const Processor = await loadProcessor();
        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: {
                revision: 1,
                plugins: { core: 1 },
                cables: [],
                modules: [{ id: 'out1', type: 'out', pluginId: 'core', params: { volume: 1 }, order: 0, rackOrder: 0 }]
            }
        });
        processor.modules.out1.instance.inputs.L.fill(2.5);
        processor.modules.out1.instance.inputs.R.fill(2.5);
        const mono = new Float32Array(128);
        processor.process([], [[mono]]);
        // Unity mono downmix of 2.5V L + 2.5V R at volume 1 is 2.5 / 5 = 0.5 (not 1.0 doubled!)
        expect(mono[0]).toBeCloseTo(0.5, 5);

        expect(() => processor.handleMessage(null)).not.toThrow();
    });

    it('does not transfer sub-views or crash on cyclic event payloads in collectTransferables', async () => {
        const Processor = await loadProcessor();
        const backing = new ArrayBuffer(64);
        const subview = new Float32Array(backing, 16, 4);
        const cyclicEvent = { data: subview };
        cyclicEvent.self = cyclicEvent;

        const def = {
            id: 'event-emitter',
            name: 'EventEmitter',
            hp: 4,
            color: 'module-color-one',
            category: 'utility',
            createDSP({ bufferSize = 128 } = {}) {
                let sent = false;
                return {
                    params: {},
                    inputs: {},
                    outputs: { out: new Float32Array(bufferSize) },
                    leds: {},
                    process() {},
                    reset() {},
                    drainEvents() {
                        if (sent) return [];
                        sent = true;
                        return [cyclicEvent];
                    }
                };
            },
            ui: { outputs: [{ id: 'out', label: 'Out', port: 'out', signal: 'audio' }] }
        };
        registerWorkletPlugin({
            id: 'audit-transfer-plugin',
            apiVersion: 1,
            patchVersion: 1,
            modules: new Map([[def.id, def]])
        });

        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: {
                revision: 1,
                plugins: { 'audit-transfer-plugin': 1 },
                cables: [],
                modules: [{ id: 'e1', type: 'event-emitter', pluginId: 'audit-transfer-plugin', params: {}, order: 0, rackOrder: 0 }]
            }
        });
        processor.process([], [[new Float32Array(128), new Float32Array(128)]]);
        const call = processor.port.postMessage.mock.calls.find(([msg]) => msg.type === 'module-event');
        expect(call).toBeTruthy();
        expect(call[1]).toEqual([]);
    });

    it('masks MIDI bytes and ignores invalid paramSerial values', async () => {
        const Processor = await loadProcessor();
        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            replace: true,
            topology: {
                revision: 1,
                plugins: { core: 1 },
                cables: [],
                modules: [{ id: 'osc', type: 'vco', pluginId: 'core', params: { coarse: 0.5 }, order: 0, rackOrder: 0 }]
            }
        });
        processor.handleMessage({ type: 'param', moduleId: 'osc', param: 'coarse', value: 0.6, serial: 5 });
        processor.handleMessage({ type: 'param', moduleId: 'osc', param: 'coarse', value: 0.7, serial: Number.NaN });
        expect(processor.paramSerial).toBe(5);

        processor.handleMessage({ type: 'midi', data: [0xb0, 200, 300], audioTime: 0 });
        expect(processor.midi.getCCValue(0, 200 & 0x7f)).toBe(300 & 0x7f);
    });
});

describe('Batch 1: AudioWorkletEngine & RackHost lifecycle races', () => {
    it('prevents out-of-order setPatchState plugin loads from clobbering newer topologies and handles stop() mid-load', async () => {
        const pluginDeferred = Promise.withResolvers();
        const audioCtx = Object.assign(new EventTarget(), {
            sampleRate: 48000,
            state: 'running',
            audioWorklet: { addModule: vi.fn(() => pluginDeferred.promise) }
        });
        const registry = {
            getPlugin: id => (id === 'slow-plugin' ? { manifest: { workletUrl: '/slow.js' } } : { manifest: {} }),
            getPluginForModule: type => (type === 'slow' ? 'slow-plugin' : 'core'),
            getModuleOrder: () => 0
        };
        const engine = new AudioWorkletEngine({ audioCtx, registry, requestTimeoutMs: 100 });
        engine.node = createMockNode();

        const slowState = { plugins: { 'slow-plugin': 1 }, modules: [{ id: 's1', type: 'slow', row: 1, index: 0 }], params: {}, cables: [] };
        const fastState = { plugins: { core: 1 }, modules: [{ id: 'c1', type: 'vco', row: 1, index: 0 }], params: {}, cables: [] };

        const firstPromise = engine.setPatchState(slowState);
        const secondPromise = engine.setPatchState(fastState);
        await Promise.resolve();
        await Promise.resolve();
        const fastCalls = engine.node.port.postMessage.mock.calls.filter(([m]) => m.type === 'topology');
        expect(fastCalls).toHaveLength(1);
        engine.handleMessage({ type: 'topology-active', revision: fastCalls[0][0].topology.revision });
        await expect(secondPromise).resolves.toBe(fastCalls[0][0].topology.revision);

        // Now resolve the older slow plugin load: it MUST NOT overwrite the newer fast topology!
        pluginDeferred.resolve();
        await expect(firstPromise).rejects.toMatchObject({ code: 'rack-changed' });
        const allTopologyCalls = engine.node.port.postMessage.mock.calls.filter(([m]) => m.type === 'topology');
        expect(allTopologyCalls).toHaveLength(1);
        expect(allTopologyCalls[0][0].topology.modules[0].id).toBe('c1');
    });

    it('recovers revision tracking after a failed topology so telemetry and commands remain usable', async () => {
        const audioCtx = Object.assign(new EventTarget(), { sampleRate: 48000, state: 'running' });
        const registry = { getPluginForModule: () => 'core', getModuleOrder: () => 0 };
        const onTelemetry = vi.fn();
        const engine = new AudioWorkletEngine({ audioCtx, registry, onTelemetry, requestTimeoutMs: 50 });
        engine.node = createMockNode();
        engine.revision = 1;
        engine.activeRevision = 1;

        const failed = engine.setPatchState({ plugins: { core: 1 }, modules: [], params: {}, cables: [] });
        await Promise.resolve();
        await Promise.resolve();
        engine.handleMessage({ type: 'host-error', revision: 2, message: 'bad topology' });
        await expect(failed).rejects.toThrow('bad topology');

        // Engine revision must reconcile back to activeRevision (1) so telemetry from active graph still applies!
        expect(engine.revision).toBe(1);
        expect(engine.applyTelemetry({ revision: 1, paramSerial: 0, modules: {} })).toBe(true);
        expect(onTelemetry).toHaveBeenCalledTimes(1);
    });

    it('sends shutdown and detaches port listeners on engine.stop()', () => {
        const audioCtx = Object.assign(new EventTarget(), { sampleRate: 48000, state: 'running' });
        const engine = new AudioWorkletEngine({ audioCtx });
        const node = createMockNode();
        node.port.onmessage = event => engine.handleMessage(event.data);
        engine.node = node;

        engine.stop();
        expect(node.port.postMessage).toHaveBeenCalledWith({ type: 'shutdown' });
        expect(node.port.onmessage).toBeNull();
        expect(node.onprocessorerror).toBeNull();
        expect(node.port.close).toHaveBeenCalledTimes(1);
        expect(node.disconnect).toHaveBeenCalledTimes(1);
    });

    it('rolls back RackHost.addModule if createDSP throws and awaits startingAudio during stopAudio', async () => {
        await loadCorePlugin();
        const throwingRegistry = {
            get: type => type === 'broken' ? {
                id: 'broken', name: 'Broken', hp: 4, color: 'module-color-one', category: 'utility',
                createDSP() { throw new Error('dsp init failed'); },
                ui: {}
            } : pluginRegistry.get(type),
            has: type => type === 'broken' || pluginRegistry.has(type),
            getPluginForModule: type => type === 'broken' ? 'broken' : pluginRegistry.getPluginForModule(type),
            getModuleOrder: () => 0,
            getPatchDependencies: () => ({ core: 1 })
        };
        const host = new RackHost({ registry: throwingRegistry });
        expect(() => host.addModule('broken')).toThrow('dsp init failed');
        expect(host.state.modules.size).toBe(0);
        expect(host.state.getRow(1)).toEqual([]);

        // stopAudio during pending startAudio cancels cleanly without emitting audio-started after audio-stopped
        const engineInit = Promise.withResolvers();
        const events = [];
        const fakeEngine = {
            setPatchState: vi.fn(async () => 1),
            start: vi.fn(),
            stop: vi.fn(),
            captureRuntimeStates: vi.fn(async () => ({}))
        };
        const racingHost = new RackHost({
            registry: pluginRegistry,
            audioEngineFactory: () => engineInit.promise
        });
        racingHost.subscribe(e => events.push(e.type));
        const startPromise = racingHost.startAudio({ sampleRate: 48000 });
        const stopPromise = racingHost.stopAudio();
        engineInit.resolve(fakeEngine);

        await Promise.allSettled([startPromise, stopPromise]);
        expect(racingHost.engine).toBeNull();
        expect(fakeEngine.start).not.toHaveBeenCalled();
        expect(fakeEngine.stop).toHaveBeenCalled();
        expect(events).not.toContain('audio-started');
    });

    it('preserves row index ordering when loading an unsorted modules array and rejects prototype-polluting midiMappings', async () => {
        await loadCorePlugin();
        const state = new RackState();
        state.loadPatch({
            version: 3,
            plugins: { core: 1 },
            modules: [
                { id: 'c', type: 'vco', row: 1, index: 2 },
                { id: 'b', type: 'vco', row: 1, index: 1 },
                { id: 'a', type: 'vco', row: 1, index: 0 }
            ],
            params: {},
            cables: [],
            midiMappings: {}
        }, pluginRegistry);
        expect(state.getRow(1)).toEqual(['a', 'b', 'c']);

        const hostile = JSON.parse('{"version":3,"plugins":{"core":1},"modules":[],"params":{},"cables":[],"midiMappings":{"__proto__":{"moduleId":"x"}}}');
        expect(() => normalizePatch(hostile, { registry: pluginRegistry })).toThrow(/MIDI mapping/i);

        const dangling = {
            version: 3,
            plugins: { core: 1 },
            modules: [],
            params: {},
            cables: [],
            midiMappings: { '0:74': { moduleId: 'ghost', paramId: 'coarse', min: 0, max: 1 } }
        };
        expect(() => normalizePatch(dangling, { registry: pluginRegistry })).toThrow(/missing module/i);
    });

    it('enforces PATCH_LIMITS in RackHost.pasteModules and exposes PatchDraftService.isBusy', async () => {
        await loadCorePlugin();
        const host = new RackHost({ registry: pluginRegistry });
        // Fill state near max modules limit using tiny valid fragment
        for (let i = 0; i < PATCH_LIMITS.rows - 1; i++) host.state.addRow();
        let count = 0;
        for (let r = 1; r <= PATCH_LIMITS.rows && count < PATCH_LIMITS.modules; r++) {
            while (count < PATCH_LIMITS.modules && host.state.getRowHP(r, pluginRegistry) + 4 <= host.state.maxHPPerRow) {
                host.state.addModule('vco', pluginRegistry, { row: r });
                count++;
            }
        }
        const oneMore = {
            version: 3,
            plugins: { core: 1 },
            modules: [{ id: 'extra', type: 'vco', row: 1, index: 0 }],
            params: {},
            cables: [],
            midiMappings: {}
        };
        await expect(host.pasteModules(oneMore, { row: 1 })).rejects.toThrow(/maximum|limit|rows|modules/i);

        const drafts = new PatchDraftService({ app: { host, patchLibrary: null }, registry: pluginRegistry });
        expect(drafts.isBusy).toBe(false);
        let busyInside = false;
        await drafts.exclusive(async () => { busyInside = drafts.isBusy; });
        expect(busyInside).toBe(true);
        expect(drafts.isBusy).toBe(false);
    });
});
