// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
    accumulateSocketBuffer,
    createPeakHold,
    createSocketAccumulator,
    formatSignedVolts,
    formatSocketSpecLine,
    formatSocketTooltip,
    resetSocketAccumulator,
    snapshotSocketAccumulator
} from '../../src/js/audio/socket-probe.js';
import {
    createSocketInspector,
    SOCKET_TOOLTIP_EVENT,
    SOCKET_TOOLTIP_KEY
} from '../../src/js/ui/socket-inspector.js';
import { RackState } from '../../src/js/app/rack-state.js';
import { CORE_MODULE_DEFINITIONS } from '../../src/js/rack/core-definitions.js';

let Processor;

function createCoreRegistry() {
    const map = new Map(CORE_MODULE_DEFINITIONS.map(def => [def.id, def]));
    return {
        get: id => map.get(id),
        has: id => map.has(id)
    };
}

beforeAll(async () => {
    globalThis.sampleRate = 48000;
    globalThis.currentTime = 0;
    globalThis.AudioWorkletProcessor = class {
        constructor() {
            this.port = { postMessage: vi.fn(), onmessage: null };
        }
    };
    globalThis.registerProcessor = (_name, implementation) => {
        Processor = implementation;
    };
    await import('../../src/js/audio/worklet/processor.js');
});

describe('socket-probe helpers', () => {
    it('accumulates arbitrary buffer sizes and isolates non-finite samples', () => {
        const acc = createSocketAccumulator();
        expect(snapshotSocketAccumulator(acc, 1, 48000)).toBeNull();

        accumulateSocketBuffer(acc, new Float32Array([-4, 0, 4, NaN]));
        accumulateSocketBuffer(acc, new Float32Array([Infinity, 2]));
        const snap = snapshotSocketAccumulator(acc, 7, 48000);
        expect(snap).toMatchObject({
            probeId: 7,
            samples: 6,
            currentV: 2,
            minV: -4,
            maxV: 4,
            nonFiniteCount: 2
        });
        expect(snap.rmsV).toBeCloseTo(Math.sqrt((16 + 0 + 16 + 4) / 4), 6);
        expect(snap.dcOffsetV).toBeCloseTo(0.5, 6);
        expect(snap.windowMs).toBeCloseTo((6 * 1000) / 48000, 6);

        resetSocketAccumulator(acc);
        accumulateSocketBuffer(acc, new Float32Array([NaN, -Infinity]));
        const allBad = snapshotSocketAccumulator(acc, 8, 48000);
        expect(allBad).toMatchObject({
            probeId: 8,
            samples: 2,
            currentV: null,
            minV: null,
            maxV: null,
            rmsV: null,
            nonFiniteCount: 2
        });
    });

    it('holds exact observed peak values across holdMs without fake decay', () => {
        const hold = createPeakHold({ holdMs: 400 });
        const pulse = hold.update({ probeId: 1, currentV: 0, minV: 0, maxV: 10, rmsV: 1.2, nonFiniteCount: 0 }, 100);
        expect(pulse.maxV).toBe(10);

        const held = hold.update({ probeId: 1, currentV: 0, minV: 0, maxV: 0, rmsV: 0, nonFiniteCount: 0 }, 450);
        expect(held.maxV).toBe(10);
        expect(held.currentV).toBe(0);

        const released = hold.update({ probeId: 1, currentV: 0, minV: 0, maxV: 0, rmsV: 0, nonFiniteCount: 0 }, 500);
        expect(released.maxV).toBe(0);
    });

    it('formats signed volts without -0.00V, trims fractional bounds, and adapts RMS by signal type', () => {
        expect(formatSignedVolts(-0.001)).toBe('+0.00V');
        expect(formatSignedVolts(0)).toBe('+0.00V');
        expect(formatSignedVolts(-4.986)).toBe('-4.99V');

        expect(formatSocketSpecLine({
            moduleId: 'midi_1', port: 'pitch', direction: 'output', signal: 'cv',
            specMinV: -8, specMaxV: 8.583333333333334, connected: false
        })).toBe('midi_1.pitch · cv · -8..+8.58V');

        expect(formatSocketSpecLine({
            moduleId: 'sat_1', port: 'inR', direction: 'input', signal: 'audio',
            specMinV: -5, specMaxV: 5, normalV: 0, connected: false
        })).toBe('sat_1.inR · audio · -5..+5V');

        expect(formatSocketSpecLine({
            moduleId: 'tx', port: 'link', direction: 'output', signal: 'octo-link',
            specMinV: 0, specMaxV: 0, connected: true
        })).toBe('tx.link · octo-link · 8 lanes');

        const audioTip = formatSocketTooltip(
            { moduleId: 'vco_1', port: 'ramp', direction: 'output', signal: 'audio', specMinV: -5, specMaxV: 5, connected: true },
            { currentV: 1.25, minV: -4.98, maxV: 4.99, rmsV: 2.88, nonFiniteCount: 0 }
        );
        expect(audioTip).toBe('vco_1.ramp · audio · -5..+5V\nnow +1.25V · min -4.98V · max +4.99V · RMS 2.88V');

        const cvTip = formatSocketTooltip(
            { moduleId: 'div_1', port: 'out1', direction: 'output', signal: 'trigger', specMinV: 0, specMaxV: 10, connected: true },
            { currentV: 0, minV: 0, maxV: 10, rmsV: 1.5, nonFiniteCount: 0 }
        );
        expect(cvTip).toBe('div_1.out1 · trigger · 0..+10V\nnow +0.00V · min +0.00V · max +10.00V');

        const nanTip = formatSocketTooltip(
            { moduleId: 'bad', port: 'out', direction: 'output', signal: 'audio', specMinV: -5, specMaxV: 5, connected: false },
            { currentV: null, minV: null, maxV: null, rmsV: null, nonFiniteCount: 128 }
        );
        expect(nanTip).toBe('bad.out · audio · -5..+5V\nNaN / non-finite');
    });
});

describe('EurorackProcessor hover socket probe', () => {
    function renderTelemetry(processor, blocks = 14) {
        const outputs = [[new Float32Array(128), new Float32Array(128)]];
        processor.port.postMessage.mockClear();
        for (let i = 0; i < blocks; i += 1) processor.process([], outputs);
        return processor.port.postMessage.mock.calls
            .map(([msg]) => msg)
            .filter(msg => msg.type === 'telemetry');
    }

    it('omits socketProbe when idle and probes unpatched outputs, OUT inputs, and OCTO Receive outputs', () => {
        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            topology: {
                revision: 1,
                plugins: { core: 1 },
                modules: [
                    { id: 'osc', type: 'vco', pluginId: 'core', params: { coarse: 0.45 }, order: 0, rackOrder: 0 },
                    { id: 'tx', type: 'octo-send', pluginId: 'core', params: {}, order: 1, rackOrder: 1 },
                    { id: 'rx', type: 'octo-receive', pluginId: 'core', params: {}, order: 2, rackOrder: 2 },
                    { id: 'main', type: 'out', pluginId: 'core', params: { volume: 0.5 }, order: 3, rackOrder: 3 }
                ],
                cables: [
                    { fromModule: 'osc', fromPort: 'ramp', toModule: 'tx', toPort: 'in1' },
                    { fromModule: 'tx', fromPort: 'link', toModule: 'rx', toPort: 'link' },
                    { fromModule: 'rx', fromPort: 'out1', toModule: 'main', toPort: 'L' }
                ]
            }
        });

        // Idle: no socketProbe attached.
        const idlePackets = renderTelemetry(processor);
        expect(idlePackets.length).toBeGreaterThan(0);
        expect(idlePackets[0].socketProbe).toBeUndefined();

        // Unpatched output (osc.triangle).
        processor.handleMessage({
            type: 'set-socket-probe',
            target: { probeId: 1, moduleId: 'osc', direction: 'output', port: 'triangle' }
        });
        const triProbe = renderTelemetry(processor)[0].socketProbe;
        expect(triProbe.probeId).toBe(1);
        expect(triProbe.maxV).toBeGreaterThan(4);
        expect(triProbe.minV).toBeLessThan(-4);
        expect(triProbe.rmsV).toBeGreaterThan(2);

        // OUT input (OUT skips process() in processor.js, so this verifies pre-skip sampling).
        processor.handleMessage({
            type: 'set-socket-probe',
            target: { probeId: 2, moduleId: 'main', direction: 'input', port: 'L' }
        });
        const outProbe = renderTelemetry(processor)[0].socketProbe;
        expect(outProbe.probeId).toBe(2);
        expect(outProbe.maxV).toBeGreaterThan(4);
        expect(outProbe.minV).toBeLessThan(-4);

        // OCTO Receive output (filled inside commitFeedback()).
        processor.handleMessage({
            type: 'set-socket-probe',
            target: { probeId: 3, moduleId: 'rx', direction: 'output', port: 'out1' }
        });
        const octoProbe = renderTelemetry(processor)[0].socketProbe;
        expect(octoProbe.probeId).toBe(3);
        expect(octoProbe.maxV).toBeGreaterThan(4);

        // octo-link produces no probe reading.
        processor.handleMessage({
            type: 'set-socket-probe',
            target: { probeId: 4, moduleId: 'tx', direction: 'output', port: 'link' }
        });
        expect(renderTelemetry(processor)[0].socketProbe).toBeUndefined();

        // Malformed probe message clears without emitting host-error.
        processor.port.postMessage.mockClear();
        processor.handleMessage({ type: 'set-socket-probe', target: { probeId: -1 } });
        expect(processor.port.postMessage).not.toHaveBeenCalled();

        // Removing the probed module clears its reading cleanly on topology activation.
        processor.handleMessage({
            type: 'set-socket-probe',
            target: { probeId: 5, moduleId: 'osc', direction: 'output', port: 'ramp' }
        });
        processor.handleMessage({
            type: 'topology',
            topology: { revision: 2, plugins: { core: 1 }, modules: [], cables: [] }
        });
        expect(renderTelemetry(processor)[0].socketProbe).toBeUndefined();
    });

    it('captures short 1 ms DIV trigger pulses across a 30 Hz telemetry window', () => {
        const processor = new Processor();
        processor.handleMessage({
            type: 'topology',
            topology: {
                revision: 1,
                plugins: { core: 1 },
                modules: [
                    { id: 'clk', type: 'clk', pluginId: 'core', params: { rate: 1 }, order: 0, rackOrder: 0 },
                    { id: 'div', type: 'div', pluginId: 'core', params: { rate1: 0.5 }, order: 1, rackOrder: 1 }
                ],
                cables: [
                    { fromModule: 'clk', fromPort: 'clock', toModule: 'div', toPort: 'clock' }
                ]
            }
        });
        processor.handleMessage({
            type: 'set-socket-probe',
            target: { probeId: 10, moduleId: 'div', direction: 'output', port: 'out1' }
        });
        const outputs = [[new Float32Array(128), new Float32Array(128)]];
        let sawPulse = false;
        for (let i = 0; i < 120; i += 1) {
            processor.process([], outputs);
        }
        const probes = processor.port.postMessage.mock.calls
            .map(([msg]) => msg)
            .filter(msg => msg.type === 'telemetry' && msg.socketProbe)
            .map(msg => msg.socketProbe);
        sawPulse = probes.some(p => p.maxV >= 9.9);
        expect(sawPulse).toBe(true);
    });
});

describe('createSocketInspector', () => {
    function createMockHost() {
        const registry = createCoreRegistry();
        const state = new RackState();
        const listeners = new Set();
        const setSocketProbe = vi.fn();
        const host = {
            registry,
            state,
            engine: null,
            audioCtx: null,
            setSocketProbe,
            subscribe(fn) {
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            emit(event) {
                for (const fn of listeners) fn(event);
            }
        };
        return host;
    }

    function makeJack(moduleId, dir, port, domSignal = 'any') {
        const el = document.createElement('div');
        el.className = `jack ${dir}`;
        el.dataset.module = moduleId;
        el.dataset.dir = dir;
        el.dataset.port = port;
        el.dataset.signal = domSignal;
        document.body.append(el);
        return el;
    }

    it('uses registry signal over DOM data-signal, skips probes on unpatched inputs, and drops stale probeIds', () => {
        document.body.innerHTML = '';
        const host = createMockHost();
        host.state.addModule('joystick', host.registry, { id: 'joy', row: 1 });
        host.state.addModule('sat', host.registry, { id: 'sat', row: 1 });
        host.engine = { running: true };
        host.audioCtx = { state: 'running' };

        let clock = 1000;
        const inspector = createSocketInspector({ host, document, now: () => clock, holdMs: 400 });
        expect(document[SOCKET_TOOLTIP_KEY]).toBe(inspector.provider);

        // joystick DOM data-signal is 'any', but registry declares 'cv'.
        const joyX = makeJack('joy', 'output', 'x', 'any');
        inspector.provider.inspect(joyX);
        expect(host.setSocketProbe).toHaveBeenLastCalledWith({
            probeId: 1, moduleId: 'joy', direction: 'output', port: 'x'
        });
        expect(inspector.provider.getText(joyX)).toBe('joy.x · cv · -5..+10V');

        // Stale probeId is ignored.
        host.emit({ type: 'socket-probe', reading: { probeId: 99, currentV: 9, minV: 9, maxV: 9, rmsV: 9, nonFiniteCount: 0 } });
        expect(inspector.provider.getText(joyX)).toBe('joy.x · cv · -5..+10V');

        // Matching probeId populates line 2 without RMS (since registry signal is 'cv').
        host.emit({ type: 'socket-probe', reading: { probeId: 1, currentV: 2.5, minV: -1, maxV: 5, rmsV: 2, nonFiniteCount: 0 } });
        expect(inspector.provider.getText(joyX)).toBe('joy.x · cv · -5..+10V\nnow +2.50V · min -1.00V · max +5.00V');

        // Unpatched internally-normalled input (sat.inR) cancels probe and renders static spec only.
        const satR = makeJack('sat', 'input', 'inR', 'audio');
        inspector.provider.inspect(satR);
        expect(host.setSocketProbe).toHaveBeenLastCalledWith(null);
        expect(inspector.provider.getText(satR)).toBe('sat.inR · audio · -5..+5V');

        // Unknown / hand-rolled custom jack returns null cleanly without throwing.
        const unknown = makeJack('missing', 'output', 'foo');
        expect(inspector.provider.getText(unknown)).toBeNull();

        // Patching sat.inR while hovered starts a live probe automatically on cables-changed.
        inspector.provider.inspect(satR);
        host.state.connect({ fromModule: 'joy', fromPort: 'x', toModule: 'sat', toPort: 'inR' }, { registry: host.registry });
        host.emit({ type: 'cables-changed' });
        expect(host.setSocketProbe).toHaveBeenLastCalledWith({
            probeId: 2, moduleId: 'sat', direction: 'input', port: 'inR'
        });

        inspector.dispose();
        expect(document[SOCKET_TOOLTIP_KEY]).toBeUndefined();
        expect(host.setSocketProbe).toHaveBeenLastCalledWith(null);
    });

    it('gates provider registration and active probes via enabled / setEnabled', () => {
        document.body.innerHTML = '';
        const host = createMockHost();
        host.state.addModule('joystick', host.registry, { id: 'joy', row: 1 });
        host.engine = { running: true };
        host.audioCtx = { state: 'running' };
        const events = [];
        const onProvider = event => events.push(event.detail);
        document.addEventListener(SOCKET_TOOLTIP_EVENT, onProvider);

        const joyX = makeJack('joy', 'output', 'x', 'any');
        const inspector = createSocketInspector({ host, document, enabled: false });
        expect(inspector.isEnabled()).toBe(false);
        expect(document[SOCKET_TOOLTIP_KEY]).toBeUndefined();
        expect(inspector.provider.getText(joyX)).toBeNull();
        inspector.provider.inspect(joyX);
        expect(host.setSocketProbe).not.toHaveBeenCalled();

        inspector.setEnabled(true);
        expect(inspector.isEnabled()).toBe(true);
        expect(document[SOCKET_TOOLTIP_KEY]).toBe(inspector.provider);
        expect(events).toEqual([inspector.provider]);
        inspector.provider.inspect(joyX);
        expect(host.setSocketProbe).toHaveBeenLastCalledWith({
            probeId: 1, moduleId: 'joy', direction: 'output', port: 'x'
        });

        inspector.setEnabled(false);
        expect(inspector.isEnabled()).toBe(false);
        expect(document[SOCKET_TOOLTIP_KEY]).toBeUndefined();
        expect(events).toEqual([inspector.provider, null]);
        expect(host.setSocketProbe).toHaveBeenLastCalledWith(null);
        expect(inspector.provider.getText(joyX)).toBeNull();

        inspector.dispose();
        document.removeEventListener(SOCKET_TOOLTIP_EVENT, onProvider);
    });
});
