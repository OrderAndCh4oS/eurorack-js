// Run from the repo root with Node. Uses audio volts and checks clock outputs as CV.
import assert from 'node:assert/strict';
import changes from '../../src/js/modules/changes/index.js';
import crush from '../../src/js/modules/crush/index.js';
import percussion from '../../src/js/modules/fold-perc/index.js';
import formant from '../../src/js/modules/formant/index.js';
import sampler from '../../src/js/modules/slice-sampler/index.js';

function exercise(definition, sampleRate) {
    const bufferSize = 128;
    const dsp = definition.createDSP({ sampleRate, bufferSize });
    const channels = Object.values(dsp.outputs);
    const halfSecond = Math.round(sampleRate / 2);
    const params = dsp.params;
    dsp.onInputConnected?.('inR');
    let peak = 0, energy = 0, tail = 0, tailPeak = 0, count = 0;

    for (let at = 0; at < sampleRate * 60; at += bufferSize) {
        const part = Math.floor(at / sampleRate), high = part % 2;
        if (definition === crush) Object.assign(params, { tone: high, bits: 1 - high, rate: high, mix: 1 });
        if (definition === formant) Object.assign(params, { quality: 1, drive: 1, resonance: 1, vowel: high, mix: 1 });
        if (definition === changes) params.chordDiv = [1, 2, 4, 8][part % 4];
        if (definition === percussion) Object.assign(params, { mode: part % 3, range: 2, harmonic: 1, damp: high, fold: 1, decay: 0.5, studio: 1 });
        if (definition === sampler) Object.assign(params, { kit: 1 + part % 4, methodA: 3, methodB: 3, tuneA: 24 * (high ? 1 : -1), tuneB: 12, levelA: 1, levelB: 1 });

        for (let i = 0; i < bufferSize; i++) {
            const n = at + i, driven = n < sampleRate * 52;
            const signal = driven ? 4.7 * Math.sin(2 * Math.PI * n * 503 / sampleRate) : 0;
            const edge = driven && n % halfSecond < 64 ? 10 : 0;
            switch (definition.id) {
                case 'changes': dsp.inputs.clock[i] = edge; break;
                case 'crush': dsp.inputs.inL[i] = signal; dsp.inputs.inR[i] = -signal; break;
                case 'fold-perc': dsp.inputs.trigger[i] = edge; break;
                case 'formant': dsp.inputs.audio[i] = signal; dsp.inputs.inR[i] = -signal; break;
                case 'slice-sampler': dsp.inputs.trigA[i] = edge; dsp.inputs.trigB[i] = edge; break;
            }
        }
        dsp.process();
        for (const output of channels) {
            for (let i = 0; i < bufferSize && at + i < 60 * sampleRate; i++) {
                const value = output[i];
                assert.ok(Number.isFinite(value));
                peak = Math.max(peak, Math.abs(value));
                energy += value * value;
                if (at + i >= 59 * sampleRate) {
                    tail += value;
                    tailPeak = Math.max(tailPeak, Math.abs(value));
                    count++;
                }
            }
        }
    }

    assert.ok(peak > 0 && peak <= (definition === changes ? 10 : 5));
    if (definition !== changes) assert.ok(tailPeak < 0.002);
    return { module: definition.id, sampleRate, peak, rms: Math.sqrt(energy / (60 * sampleRate * channels.length)), tailDC: tail / count, tailPeak };
}
const rows = [];
for (const sampleRate of [44100, 48000, 96000]) {
    for (const module of [changes, crush, percussion, formant, sampler]) rows.push(exercise(module, sampleRate));
}
console.table(rows);
