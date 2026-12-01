import { describe, expect, it } from 'vitest';
import { CORE_MODULE_DEFINITIONS } from '../../src/js/rack/core-definitions.js';
import { compileGraph } from '../../src/js/audio/graph.js';
import patch from '../../src/js/config/patches/test-vocoder.js';

const SAMPLE_RATE = 48000;
const BUFFER_SIZE = 128;
const RENDER_SECONDS = 4;

const DEFINITIONS = new Map(CORE_MODULE_DEFINITIONS.map(def => [def.id, def]));

function seededRandom(seed = 0x51b11a) {
    let state = seed >>> 0;
    return () => {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

function renderVocoderPatch(sibilance) {
    const modules = {};
    for (const [rackOrder, mod] of patch.state.modules.entries()) {
        const def = DEFINITIONS.get(mod.type);
        const options = { sampleRate: SAMPLE_RATE, bufferSize: BUFFER_SIZE };
        if (mod.type === 'nse') options.random = seededRandom();
        const instance = def.createDSP(options);
        Object.assign(instance.params, structuredClone(patch.state.params[mod.id] || {}));
        if (mod.id === 'vocoder') instance.params.sibilance = sibilance;
        modules[mod.id] = { def, instance, rackOrder };
    }
    const graph = compileGraph({ modules, cables: patch.state.cables, blockSize: BUFFER_SIZE });
    const blocks = Math.ceil(RENDER_SECONDS * SAMPLE_RATE / BUFFER_SIZE);
    const out = new Float32Array(blocks * BUFFER_SIZE);
    let peak = 0;
    let sumSq = 0;
    let finite = true;

    for (let block = 0; block < blocks; block++) {
        for (const id of graph.processOrder) {
            graph.route(id);
            modules[id].instance.process();
        }
        graph.commitFeedback();
        const buf = modules.vocoder.instance.outputs.out;
        out.set(buf, block * BUFFER_SIZE);
        for (let i = 0; i < BUFFER_SIZE; i++) {
            const sample = buf[i];
            if (!Number.isFinite(sample)) finite = false;
            sumSq += sample * sample;
            peak = Math.max(peak, Math.abs(sample));
        }
    }

    return { out, rms: Math.sqrt(sumSq / out.length), peak, finite };
}

describe('Test - Vocoder Sibilance staging', () => {
    it('routes the actual patch graph with audible sibilance and rail-safe output', () => {
        const off = renderVocoderPatch(0);
        const on = renderVocoderPatch(1);
        let diffSq = 0;
        for (let i = 0; i < off.out.length; i++) {
            const d = on.out[i] - off.out[i];
            diffSq += d * d;
        }
        const diffRms = Math.sqrt(diffSq / off.out.length);

        expect(off.finite).toBe(true);
        expect(on.finite).toBe(true);
        expect(off.rms).toBeGreaterThan(0.2);
        expect(diffRms).toBeGreaterThan(0.1);
        expect(diffRms).toBeGreaterThan(off.rms * 0.15);
        expect(on.rms).toBeGreaterThan(off.rms);
        expect(off.peak).toBeLessThanOrEqual(5);
        expect(on.peak).toBeLessThanOrEqual(5);
    });
});
