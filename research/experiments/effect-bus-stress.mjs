// Run with Node 22 from the repository root. Each block is checked, including
// the ten seconds of silence after excitation and the first block after reset.
import assert from 'node:assert/strict';
import sat from '../../src/js/modules/sat/index.js';
import tape from '../../src/js/modules/tape/index.js';
import verb from '../../src/js/modules/verb/index.js';
import shimmer from '../../src/js/modules/shimmer/index.js';
import comp from '../../src/js/modules/comp/index.js';

const cases = [
    [sat, 'inL', 'inR', { drive: 1, bias: 1, tone: 1, output: 6, mix: 1 }],
    [tape, 'audio', 'inR', { time: 0, feedback: 1, mix: 1, drive: 1, wow: 1, crinkle: 1, headMode: 2, recordMode: 1 }],
    [verb, 'audioL', 'audioR', { time: 1, mix: 1, modDepth: 1, preDelay: 120, lowCut: 400 }],
    [shimmer, 'inL', 'inR', { decay: 1, shimmer: 1, interval: -12, route: 1, mix: 1, modDepth: 1, lowCut: 40 }],
    [comp, 'inL', 'inR', { mode: 2, detectorTrim: 18, threshold: 0, ratio: 1, makeup: 1 }]
];

function stress(definition, left, right, params, sampleRate, bufferSize) {
    const dsp = definition.createDSP({ sampleRate, bufferSize });
    Object.assign(dsp.params, params);
    dsp.onInputConnected?.(right);
    const input = dsp.inputs[left], inputR = dsp.inputs[right];
    const output = dsp.outputs.outL ?? dsp.outputs.out, outputR = dsp.outputs.outR;
    const totalFrames = 60 * sampleRate;
    let peak = 0, tail = 0;
    for (let frame = 0; frame < totalFrames; frame += bufferSize) {
        for (let i = 0; i < bufferSize; i++) {
            const t = (frame + i) / sampleRate;
            const signal = t < 50 ? 4.5 * Math.sin(2 * Math.PI * 509 * t) + 0.4 : 0;
            input[i] = signal;
            inputR[i] = -signal * 0.8;
        }
        const seconds = frame / sampleRate;
        if (definition === sat) dsp.params.mode = Math.min(2, Math.floor(seconds / 16));
        if (definition === tape) dsp.params.transport = seconds < 25 || seconds > 42 ? 0 : seconds < 40 ? 1 : 2;
        if (definition === shimmer) dsp.params.freeze = Number(seconds >= 28 && seconds < 38);
        dsp.process();
        for (let i = 0; i < bufferSize; i++) {
            const magnitude = Math.max(Math.abs(output[i]), Math.abs(outputR[i]));
            if (!(magnitude <= 5)) throw new Error(`${definition.id} at frame ${frame+i} exceeded its rails: ${magnitude}`);
            peak = Math.max(peak, magnitude);
            if (frame+i >= totalFrames - sampleRate) tail = Math.max(tail, magnitude);
        }
    }
    dsp.reset();
    // Reset discards the tank, transport and filter history; disconnect the stimulus.
    input.fill(0);
    inputR.fill(0);
    dsp.process();
    assert.equal(dsp.inputs[left], input);
    assert.equal(dsp.outputs.outL ?? dsp.outputs.out, output);
    assert.ok(output.every(sample => sample === 0));
    assert.ok(outputR.every(sample => sample === 0));
    return { module: definition.id, sampleRate, bufferSize, peak, finalSecondPeak: tail };
}

const requested = process.argv.slice(2);
for (const [definition, left, right, params] of cases) {
    if (requested.length && !requested.includes(definition.id)) continue;
    for (const sampleRate of [44100, 48000, 96000]) {
        for (const bufferSize of [128, 512]) {
            console.log(JSON.stringify(stress(definition, left, right, params, sampleRate, bufferSize)));
        }
    }
}
