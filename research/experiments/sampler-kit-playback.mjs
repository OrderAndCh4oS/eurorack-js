// Run with Node from the checkout root. Node timings cover DSP only.
import assert from 'node:assert/strict';
import sampler from '../../src/js/modules/slice-sampler/index.js';
import {factoryMedia} from '../../src/js/modules/slice-sampler/media.js';
import {readTransposedKit} from '../../src/js/modules/slice-sampler/reconstruction.js';

for (let kit = 1; kit <= 4; kit++) {
    const media = factoryMedia('A', kit);
    let worstMean = 0;
    for (const [i, start] of media.starts.entries()) {
        const period = (media.starts[i + 1] ?? media.frames) - start;
        const dsp = sampler.createDSP({sampleRate: media.sampleRate, bufferSize: period});
        Object.assign(dsp.params, {kit, methodA: 3, orderA: 3, sliceA: i + 1, levelA: 1});
        for (const mode of [2, 3]) {
            dsp.reset();
            dsp.params.playModeA = mode;
            dsp.inputs.trigA[0] = 5;
            dsp.process();
            dsp.inputs.trigA[0] = 0;
            for (let n = 0; n < media.sampleRate; n += period) dsp.process();
            const dc = dsp.outputs.outA.reduce((a, b) => a + b, 0) / period;
            worstMean = Math.max(worstMean, Math.abs(dc));
        }
    }
    assert.ok(worstMean < 0.002);
    console.log({kit: media.name, worstLoopMeanV: worstMean});
}

for (const step of [2, 4, 8, 16]) {
    for (const nyquistRatio of [1.1, 1.5]) {
        const phaseStep = Math.PI * nyquistRatio / step;
        const pcm = Float32Array.from({length: 8192}, (_, i) => Math.sin(phaseStep * i + 0.35));
        let energy = 0, original = 0;
        for (let at = 320; at < 7800; at += step) {
            energy += readTransposedKit(pcm, 0, pcm.length, at, step, pcm[at]) ** 2;
            original += pcm[at] ** 2;
        }
        console.log({step, nyquistRatio, reflectedPowerDb: 10 * Math.log10(energy / original)});
    }
}

for (const sampleRate of [22050, 44100, 48000, 96000]) {
    const block = 128, frames = 60 * sampleRate, blocks = Math.ceil(frames / block);
    const dsp = sampler.createDSP({sampleRate, bufferSize: block});
    Object.assign(dsp.params, {kit: 2, methodA: 3, methodB: 3, orderA: 3, orderB: 3,
        sliceA: 3, sliceB: 4, playModeA: 2, playModeB: 3, levelA: 1, levelB: 1});
    dsp.inputs.cv1A.fill(4);
    dsp.inputs.cv1B.fill(4);
    dsp.inputs.trigA[0] = dsp.inputs.trigB[0] = 5;
    const times = [];
    let peak = 0, energy = 0;
    for (let b = 0; b < blocks; b++) {
        const start = performance.now();
        dsp.process();
        const us = (performance.now() - start) * 1000;
        if (b * block >= 2 * sampleRate) times.push(us);
        for (const out of [dsp.outputs.outA, dsp.outputs.outB]) {
            for (const sample of out) {
                peak = Math.max(peak, Math.abs(sample));
                energy += sample * sample;
            }
        }
        dsp.inputs.trigA[0] = dsp.inputs.trigB[0] = 0;
    }
    assert.ok(Number.isFinite(peak) && peak > 0 && peak <= 5);
    times.sort((a, b) => a - b);
    console.log({sampleRate, step: 16 * 22050 / sampleRate, peakV: peak, rmsV: Math.sqrt(energy / (blocks * block * 2)),
        p50us: times[Math.floor(times.length / 2)], p99us: times[Math.floor(times.length * 0.99)], deadlineUs: 1e6 * block / sampleRate});
}
