// Spectra are Hann-windowed; all amplitudes are volts at the module output.
import anvil from '../../src/js/modules/anvil/index.js';
import tgate from '../../src/js/modules/tgate/index.js';
import { createRealFft } from '../../src/js/utils/fft.js';

const rate = 48000,
    size = 8192;
const fft = createRealFft({ size, referenceVoltage: 1, floorDb: -150 });
function binAmps(samples) {
    const transform =
        samples.length === size
            ? fft
            : createRealFft({ size: samples.length, referenceVoltage: 1, floorDb: -150 });
    const out = new Float32Array(samples.length / 2);
    transform.analyzeCircular(samples, 0, out);
    return out;
}
function strike(params, { vOct = 0, velocity = 10, length = 24000 } = {}) {
    const d = anvil.createDSP({ sampleRate: rate, bufferSize: 128 });
    Object.assign(d.params, params);
    d.inputs.vOct.fill(vOct);
    d.inputs.vel.fill(velocity);
    const audio = new Float32Array(length);
    for (let start = 0; start < length; start += 128) {
        d.inputs.trig[0] = start ? 0 : 5;
        d.process();
        audio.set(d.outputs.out.subarray(0, Math.min(128, length - start)), start);
    }
    return audio;
}
function spectrum(sample) {
    const a = binAmps(sample),
        energy = [0, 0, 0],
        cutoffs = [450, 2000];
    for (let k = 1; k < a.length; k++) {
        const f = (k * rate) / sample.length,
            e = 10 ** (a[k] / 10);
        energy[f < cutoffs[0] ? 0 : f < cutoffs[1] ? 1 : 2] += e;
    }
    const total = energy.reduce((a, b) => a + b);
    return energy.map((e) => Math.round((1000 * e) / total) / 10);
}
function band(samples, frequency) {
    const a = binAmps(samples);
    const bin = Math.round((frequency * size) / rate);
    return Math.max(...a.subarray(bin - 12, bin + 13));
}
for (let mode = 0; mode < 3; mode++) {
    const a = strike({
        mode,
        pitch: 0.42,
        harm: 0.7,
        morph: 0.3,
        fold: 0.25,
        noise: 0.2,
        decay: 0.85,
        attack: 0.05
    });
    console.log(
        'mode/bands % below 450, 450–2000, above 2000',
        mode,
        spectrum(a.slice(0, 2048)),
        spectrum(a.slice(8192, 10240))
    );
}
const clean = strike(
    { pitch: 1, morph: 0, harm: 0, noise: 0, decay: 1, fold: 0, attack: 0 },
    { vOct: Math.log2(5600 / 1046.502261), length: 24576 }
);
const folded = strike(
    { pitch: 1, morph: 0, harm: 0, noise: 0, decay: 1, fold: 1, attack: 0 },
    { vOct: Math.log2(5600 / 1046.502261), length: 24576 }
);
const naive = clean.map((v) => 4.65 * Math.sin((8 * v) / 4.65));
for (const start of [4096, 8192])
    console.log(
        '5.6 kHz fifth folds to 20 kHz, dBV, 2x / pointwise',
        start,
        band(folded.slice(start, start + size), 20000),
        band(naive.slice(start, start + size), 20000)
    );

const d = tgate.createDSP({ sampleRate: rate, bufferSize: 128 });
Object.assign(d.params, { punch: 0, range: 0 });
const output = new Float32Array(2 * size),
    classic = new Float32Array(2 * size);
for (let at = 0; at < output.length; at += 128) {
    for (let i = 0; i < 128; i++) {
        const x = 5 * Math.sin((2 * Math.PI * 15000 * (at + i)) / rate);
        d.inputs.in[i] = x;
        const u = Math.max(0, Math.abs(x) - 2.5);
        classic[at + i] = Math.sign(x) * (Math.abs(x) <= 2.5 ? Math.abs(x) : 2.5 + u - (u * u) / 10);
    }
    d.process();
    output.set(d.outputs.out, at);
}
console.log(
    'TGATE 15 kHz third folds to 3 kHz, dBV, oversampled residual / pointwise',
    band(output.slice(size), 3000),
    band(classic.slice(size), 3000)
);
