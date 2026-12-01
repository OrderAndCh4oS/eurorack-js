import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizePatch, parsePatchUrlHash, patchUrlTestInternals } from '../../src/js/app/patch-format.js';
import { createRackHost } from '../../src/js/app/rack-host.js';
import { RackState } from '../../src/js/app/rack-state.js';
import { createMidiManager } from '../../src/js/midi/midi-manager.js';
import { paginateLocalPatches } from '../../src/js/patches/catalogue-state.js';
import { CloudClient } from '../../src/js/patches/cloud-client.js';
import { beginForegroundLoad } from '../../src/js/patches/load-priority.js';
import { PluginRegistry } from '../../src/js/rack/registry.js';
import { GET as sitemapGet } from '../../web/src/routes/sitemap-patches.xml/+server.js';

function fakeModule(id, { hp = 4, onDispose } = {}) {
    return {
        id,
        name: id.toUpperCase(),
        hp,
        color: 'module-color-one',
        category: 'source',
        createDSP({ bufferSize = 512 } = {}) {
            return {
                params: { gain: 0.5 },
                inputs: {},
                outputs: { out: new Float32Array(bufferSize) },
                leds: {},
                process() {},
                reset() {},
                dispose() { onDispose?.(); }
            };
        },
        ui: {
            leds: [],
            knobs: [{ id: 'gain', label: 'Gain', param: 'gain', min: 0, max: 1, default: 0.5 }],
            inputs: [],
            outputs: [{ id: 'out', label: 'Out', port: 'out', signal: 'audio' }]
        }
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('Batch 2: control-plane boundaries, bounds, and reliability', () => {
    it('rejects unbounded rack rows, invalid MIDI mappings, and damaged compact URL references', async () => {
        expect(() => normalizePatch({
            version: 3,
            plugins: { core: 1 },
            modules: [{ id: 'vco1', type: 'vco', row: 50000000, index: 0 }],
            params: {},
            cables: [],
            midiMappings: {}
        })).toThrow('invalid rack row');

        expect(() => normalizePatch({
            version: 3,
            plugins: { core: 1 },
            modules: [{ id: 'vco1', type: 'vco', row: 1, index: 0 }],
            params: {},
            cables: [],
            midiMappings: { '0:1': { moduleId: 'vco1', paramId: 'coarse', min: NaN, max: 1 } }
        })).toThrow('non-finite range');

        expect(() => patchUrlTestInternals.parseCompactPatchUrlPayload([
            2, [], [999999, [], [], [], [], []]
        ])).toThrow('unknown token');

        await expect(parsePatchUrlHash('#patch=gz1.!!!invalid-base64!!!'))
            .rejects.toThrow('damaged or incomplete');
    });

    it('rejects oversized decompressed gzip patch payloads before parsing JSON', async () => {
        const big = 'A'.repeat(1100 * 1024);
        const compressed = await new Response(
            new Response(big).body.pipeThrough(new CompressionStream('gzip'))
        ).arrayBuffer();
        const base64url = Buffer.from(compressed).toString('base64')
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        await expect(parsePatchUrlHash(`#patch=gz1.${base64url}`))
            .rejects.toThrow('too large');
    });

    it('disposes DSPs, emits module-removed, and prunes MIDI mappings when RackHost removes a row', async () => {
        let disposed = 0;
        const registry = new PluginRegistry();
        await registry.registerPlugin({
            id: 'core',
            name: 'Core',
            version: '1.0.0',
            apiVersion: 1,
            patchVersion: 1,
            modules: [{ id: 'osc', definition: fakeModule('osc', { onDispose: () => { disposed += 1; } }) }]
        });
        const state = new RackState({ rowCount: 2 });
        disposed = 0;
        const host = createRackHost({ state, registry });
        const events = [];
        host.subscribe(event => events.push(event));

        const mod = host.addModule('osc', { row: 2 });
        state.midiMappings['0:74'] = { moduleId: mod.id, paramId: 'gain', min: 0, max: 1 };
        host.removeRow(2);

        expect(disposed).toBe(1);
        expect(events.some(e => e.type === 'module-removed' && e.moduleId === mod.id)).toBe(true);
        expect(state.midiMappings).toEqual({});
    });

    it('serializes concurrent RackHost.startAudio calls, clears rejected topologyActivation, and preserves loadPatch errors', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const registry = new PluginRegistry();
        await registry.registerPlugin({
            id: 'core', name: 'Core', version: '1.0.0', apiVersion: 1, patchVersion: 1,
            modules: [{ id: 'osc', definition: fakeModule('osc') }]
        });
        let factories = 0;
        let failSync = false;
        const fakeEngine = {
            running: true,
            start: vi.fn(),
            stop: vi.fn(),
            setParam: vi.fn(),
            setPatchState: vi.fn(async () => {
                if (failSync) throw new Error('worklet rejected');
            })
        };
        const host = createRackHost({
            state: new RackState(),
            registry,
            audioEngineFactory: async () => {
                factories += 1;
                await Promise.resolve();
                return fakeEngine;
            }
        });

        const ctx = { sampleRate: 44100 };
        const [e1, e2] = await Promise.all([host.startAudio(ctx), host.startAudio(ctx)]);
        expect(e1).toBe(e2);
        expect(factories).toBe(1);

        failSync = true;
        await host.syncTopology();
        expect(host.topologyActivation).toBeNull();

        await expect(host.loadPatch({
            version: 3, plugins: { core: 1 }, modules: [{ id: 'o1', type: 'osc', row: 1, index: 0 }],
            params: {}, cables: [], midiMappings: {}
        })).rejects.toThrow('worklet rejected');
    });

    it('prevents PluginRegistry concurrent registration races, duplicate intra-manifest modules, and listener failures', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const registry = new PluginRegistry();
        let releaseLoader;
        const gate = new Promise(resolve => { releaseLoader = resolve; });
        const manifestA = {
            id: 'ext', name: 'Ext', version: '1.0.0', apiVersion: 1, patchVersion: 1, workletUrl: '/ext.js',
            modules: [{ id: 'mod-a', load: async () => { await gate; return fakeModule('mod-a'); } }]
        };
        const manifestB = {
            id: 'ext', name: 'Ext', version: '2.0.0', apiVersion: 1, patchVersion: 1, workletUrl: '/ext2.js',
            modules: [{ id: 'mod-b', load: async () => { await gate; return fakeModule('mod-b'); } }]
        };

        const pA = registry.registerPlugin(manifestA);
        const pB = registry.registerPlugin(manifestB);
        releaseLoader();
        const results = await Promise.allSettled([pA, pB]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);

        await expect(registry.registerPlugin({
            id: 'dup-mod', name: 'Dup', version: '1.0.0', apiVersion: 1, patchVersion: 1, workletUrl: '/dup.js',
            modules: [
                { id: 'same', definition: fakeModule('same') },
                { id: 'same', definition: fakeModule('same') }
            ]
        })).rejects.toThrow('duplicate module');

        const seen = [];
        registry.subscribe(() => { throw new Error('bad listener'); });
        registry.subscribe(event => seen.push(event.type));
        registry.unregisterPlugin('ext');
        expect(seen).toEqual(['unregistered']);
    });

    it('bounds MidiManager queues, guards startLearning outside learn mode, and disposes listeners', () => {
        const manager = createMidiManager({ bufferEvents: true });
        manager.startLearning({ moduleId: 'vco1', paramId: 'coarse', min: 0, max: 1 });
        expect(manager.isLearning).toBe(false);
        manager.setLearnMode(true);
        manager.startLearning({ moduleId: 'vco1', paramId: 'coarse', min: 0, max: 1 });
        expect(manager.isLearning).toBe(true);
        manager.dispose();
        expect(manager.isLearnMode).toBe(false);
        expect(manager.isLearning).toBe(false);
    });

    it('validates ULIDs and enforces timeouts on mutating CloudClient requests', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const cloud = new CloudClient({
            fetch: (_url, { signal }) => new Promise((_, reject) => {
                signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
            })
        });
        expect(() => cloud.get('../etc/passwd')).toThrow('invalid');
        const pending = cloud.create({ name: 'Hung' });
        const rejection = expect(pending).rejects.toMatchObject({ status: 408, code: 'request_timeout' });
        await vi.advanceTimersByTimeAsync(31000);
        await rejection;
    });

    it('makes beginForegroundLoad disposer idempotent and rejects category-mismatched demo cursors', () => {
        const fakeDoc = {};
        const doneA = beginForegroundLoad(fakeDoc);
        const doneB = beginForegroundLoad(fakeDoc);
        doneA();
        doneA(); // Second call must not decrement count for doneB
        doneB();

        const demos = [
            { catalogueKey: 'a', name: 'A' },
            { catalogueKey: 'b', name: 'B' },
            { catalogueKey: 'c', name: 'C' }
        ];
        const page = paginateLocalPatches(demos, { kind: 'tests', category: 'source', limit: 1 });
        expect(() => paginateLocalPatches(demos, { kind: 'tests', category: '', cursor: page.nextCursor, limit: 1 }))
            .toThrow(expect.objectContaining({ code: 'invalid_cursor' }));
    });

    it('terminates sitemap-patches.xml cleanly when an upstream cursor repeats', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        let calls = 0;
        const response = await sitemapGet({
            request: new Request('https://eurorackjs.orderandchaos.xyz/sitemap-patches.xml'),
            locals: {
                siteOrigin: 'https://eurorackjs.orderandchaos.xyz',
                patchApi: async () => {
                    calls += 1;
                    return Response.json({ patches: [{ id: '01J0000000000000000000000A' }], nextCursor: 'stuck-cursor' });
                }
            }
        });
        expect(response.status).toBe(200);
        expect(calls).toBe(2);
    });
});
