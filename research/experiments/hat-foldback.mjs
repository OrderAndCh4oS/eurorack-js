// Compare the Classic and Metal sources. Pass "metal" to measure the new oscillator.
// Run from the repository root with node research/experiments/hat-foldback.mjs.
import hat from '../../src/js/modules/hat/index.js';

const metal = process.argv[2] === 'metal';
const sampleRate = 48000;
const bufferSize = 128;
const blocksPerSecond = sampleRate / bufferSize;
const dsp = hat.createDSP({ sampleRate, bufferSize });
Object.assign(dsp.params, { sizzle: 1, blend: 0, decay: 1, model: Number(metal) });

// The oscillators and band-pass run continuously, including before an open hit.
for (let block = 0; block < blocksPerSecond; block++) dsp.process();

const frequencies = [11760, 12720];
const bins = frequencies.map(hz => ({ hz, real: 0, imaginary: 0 }));
const envelopeRate = Math.exp(-4.5 / (0.8 * sampleRate));
let envelope = 1;
let attack = 1;
const attackRate = Math.exp(-4.5 / (.035 * sampleRate));
for (let block = 0; block < blocksPerSecond; block++) {
    dsp.inputs.trigOpen.fill(0);
    if (block === 0) dsp.inputs.trigOpen[0] = 10;
    dsp.process();
    for (let i = 0; i < bufferSize; i++) {
        // Undo the documented 5 V tanh output and known open envelope to isolate
        // the linear band-pass output. The final saturator can generate its own tones.
        const amplitude = metal ? .35 * envelope + .65 * attack : envelope;
        const filtered = Math.atanh(dsp.outputs.out[i] / 5) / (2 * amplitude);
        const sample = block * bufferSize + i;
        for (const bin of bins) {
            const angle = 2 * Math.PI * bin.hz * sample / sampleRate;
            bin.real += filtered * Math.cos(angle);
            bin.imaginary -= filtered * Math.sin(angle);
        }
        envelope *= envelopeRate;
        attack *= attackRate;
        if (attack < 1e-7) attack = 0;
    }
}

const peaks = bins.map(bin => 2 * Math.hypot(bin.real, bin.imaginary) / sampleRate);
for (const [i, hz] of frequencies.entries()) {
    console.log(`${hz} Hz peak at band-pass output: ${peaks[i].toFixed(7)} (normalized)`);
}
console.log(`12720 Hz relative to 11760 Hz: ${(20 * Math.log10(peaks[1] / peaks[0])).toFixed(2)} dB`);
