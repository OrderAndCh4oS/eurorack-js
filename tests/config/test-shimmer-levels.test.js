import { describe, expect, it } from 'vitest';
import { CORE_MODULE_DEFINITIONS } from '../../src/js/rack/core-definitions.js';
import { compileGraph } from '../../src/js/audio/graph.js';
import patch from '../../src/js/config/patches/test-shimmer.js';

const SAMPLE_RATE = 48000;
const BUFFER_SIZE = 128;
const RENDER_SECONDS = 4;

const DEFINITIONS = new Map(CORE_MODULE_DEFINITIONS.map(def => [def.id, def]));

function createMeter() {
    return { sumSquares: 0, sampleCount: 0, peak: 0, finite: true };
}

function meterBuffers(meter, buffers, gain = 1) {
    buffers.forEach(buffer => buffer.forEach(value => {
        const sample = value * gain;
        if (!Number.isFinite(sample)) meter.finite = false;
        meter.sumSquares += sample * sample;
        meter.sampleCount++;
        meter.peak = Math.max(meter.peak, Math.abs(sample));
    }));
}

function rms(meter) {
    return Math.sqrt(meter.sumSquares / meter.sampleCount);
}

describe('Test - Shimmer gain staging', () => {
    it('routes the actual patch graph with audible, rail-safe levels at every stage', () => {
        const modules = {};
        for (const [rackOrder, mod] of patch.state.modules.entries()) {
            const def = DEFINITIONS.get(mod.type);
            const instance = def.createDSP({ sampleRate: SAMPLE_RATE, bufferSize: BUFFER_SIZE });
            Object.assign(instance.params, structuredClone(patch.state.params[mod.id] || {}));
            modules[mod.id] = { def, instance, rackOrder };
        }
        const graph = compileGraph({ modules, cables: patch.state.cables, blockSize: BUFFER_SIZE });
        for (const cable of patch.state.cables) {
            modules[cable.toModule].instance.onInputConnected?.(cable.toPort);
        }

        const meters = Object.fromEntries([
            'ensemble', 'envelope', 'vca', 'inputShimmer', 'regenShimmer', 'mix', 'output'
        ].map(name => [name, createMeter()]));
        const blocks = Math.ceil(RENDER_SECONDS * SAMPLE_RATE / BUFFER_SIZE);

        for (let block = 0; block < blocks; block++) {
            for (const id of graph.processOrder) {
                graph.route(id);
                modules[id].instance.process();
            }
            graph.commitFeedback();

            meterBuffers(meters.ensemble, [modules.ensemble.instance.outputs.outA, modules.ensemble.instance.outputs.outB]);
            meterBuffers(meters.envelope, [modules.envelope.instance.outputs.env]);
            meterBuffers(meters.vca, [modules.vca.instance.outputs.ch1Out, modules.vca.instance.outputs.ch2Out]);
            meterBuffers(meters.inputShimmer, [modules.inputShimmer.instance.outputs.outL, modules.inputShimmer.instance.outputs.outR]);
            meterBuffers(meters.regenShimmer, [modules.regenShimmer.instance.outputs.outL, modules.regenShimmer.instance.outputs.outR]);
            meterBuffers(meters.mix, [modules.leftMix.instance.outputs.out, modules.rightMix.instance.outputs.out]);
            meterBuffers(meters.output, [modules.out.instance.inputs.L, modules.out.instance.inputs.R], modules.out.instance.params.volume);
        }

        Object.values(meters).forEach(meter => expect(meter.finite).toBe(true));
        expect(rms(meters.ensemble)).toBeGreaterThan(1);
        expect(rms(meters.envelope)).toBeGreaterThan(1);
        expect(rms(meters.vca)).toBeGreaterThan(0.3);
        expect(rms(meters.inputShimmer)).toBeGreaterThan(0.15);
        expect(rms(meters.regenShimmer)).toBeGreaterThan(0.15);
        expect(rms(meters.mix)).toBeGreaterThan(0.15);
        expect(rms(meters.output)).toBeGreaterThan(0.1);
        expect(meters.ensemble.peak).toBeLessThanOrEqual(5);
        expect(meters.inputShimmer.peak).toBeLessThanOrEqual(5);
        expect(meters.regenShimmer.peak).toBeLessThanOrEqual(5);
        expect(meters.output.peak).toBeLessThan(5);
    }, 30000);
});
