// Offline source comparison on f9ef573. Usage: node research/experiments/hat-listening-pair.mjs OUTPUT_DIR
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import clockModule from '../../src/js/modules/clk/index.js';
import gateSeq from '../../src/js/modules/gate-seq/index.js';
import hat from '../../src/js/modules/hat/index.js';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';

const directory = process.argv[2];
if (!directory) throw new Error('Supply an output directory for the two listening WAVs.');
const sampleRate = 48000;
const bufferSize = 128;
const options = { sampleRate, bufferSize };
const clock = clockModule.createDSP(options);
const gates = gateSeq.createDSP(options);
const stock = hat.createDSP(options);

// Fracture 168, public revision 1. CLK clocks GATES. C and D trigger closed and open HAT.
clock.params.rate = 0.4012;
const closedSteps = [1, -1, 1, -1, 1, -1, 1, -1, 1, -1, 1, -1, 1, -1, 1, 2];
const openSteps = new Array(32).fill(-1);
openSteps[30] = 1;
gates.params.pattern = [null, null,
    { length: 16, gateLength: 35, swing: 54, cells: closedSteps },
    { length: 32, gateLength: 35, swing: 50, cells: openSteps }
];
const { sizzle, decay, blend } = Object.assign(stock.params, { sizzle: 0.74, decay: 0.24, blend: 0.56 });
const pitches = [205, 295, 370, 523, 620, 840].map(hz => hz * (0.5 + 1.5 * sizzle));
const phases = new Float64Array(pitches.length);

// Offline additive reference retains each square's odd harmonics strictly below Nyquist.
// A parallel hard-edged reference must reproduce the shipping module sample for sample.
function filteredOutput() {
    const omega = 2 * Math.PI * (4000 + 8000 * sizzle) / sampleRate;
    const alpha = Math.sin(omega) / (2 * (2 + 4 * sizzle));
    const a1 = -2 * Math.cos(omega);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    return (x, envelope) => {
        const y = (alpha * (x - x2) - a1 * y1 - (1 - alpha) * y2) / (1 + alpha);
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        return Math.fround(5 * Math.tanh(2 * y * envelope));
    };
}

const hardOutput = filteredOutput();
const additiveOutput = filteredOutput();
const length = 4 * sampleRate;
const a = new Float32Array(length);
const b = new Float32Array(length);
const openDecay = Math.exp(-4.5 / ((100 + 700 * decay) / 1000 * sampleRate));
const closedDecay = Math.exp(-4.5 / ((10 + 70 * decay) / 1000 * sampleRate));
let envelope = 0;
let decayRate = 0;
let seed = 12345;
let previousOpen = 0;
let previousClosed = 0;
let clockEdges = 0;
let previousClock = 0;

for (let start = 0; start < length; start += bufferSize) {
    clock.process();
    for (let i = 0; i < bufferSize; i++) {
        const pulse = clock.outputs.clock[i];
        if (pulse >= 1 && previousClock < 1) clockEdges++;
        gates.inputs.clock[i] = clockEdges <= 32 ? pulse : 0;
        previousClock = pulse;
    }
    gates.process();
    stock.inputs.trigClosed.set(gates.outputs.c);
    stock.inputs.trigOpen.set(gates.outputs.d);
    stock.process();
    a.set(stock.outputs.out, start);

    for (let i = 0; i < bufferSize; i++) {
        const open = gates.outputs.d[i];
        const closed = gates.outputs.c[i];
        if (open >= 1 && previousOpen < 1) {
            envelope = 1;
            decayRate = openDecay;
        }
        if (closed >= 1 && previousClosed < 1) {
            envelope = 1;
            decayRate = closedDecay;
        }
        previousOpen = open;
        previousClosed = closed;

        let hard = 0;
        let additive = 0;
        for (let voice = 0; voice < pitches.length; voice++) {
            phases[voice] += pitches[voice] / sampleRate;
            if (phases[voice] > 1) phases[voice]--;
            hard += phases[voice] < 0.5 ? 1 : -1;
            const angle = 2 * Math.PI * phases[voice];
            for (let n = 1; n * pitches[voice] < sampleRate / 2; n += 2) {
                additive += 4 * Math.sin(n * angle) / (Math.PI * n);
            }
        }
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const air = ((seed >>> 16) / 32768 - 1) * blend;
        const current = hardOutput(hard / 6 * (1 - blend * 0.5) + air, envelope);
        if (current !== a[start + i]) throw new Error('Hard-edge control diverged at sample ' + (start + i));
        b[start + i] = additiveOutput(additive / 6 * (1 - blend * 0.5) + air, envelope);
        envelope *= decayRate;
        if (envelope < 1e-6) envelope = 0;
    }
}

const energy = samples => samples.reduce((sum, value) => sum + value * value, 0);
const gainB = Math.sqrt(energy(a) / energy(b));
for (let i = 0; i < length; i++) b[i] *= gainB;
await mkdir(directory, { recursive: true });
for (const [filename, samples] of [['hat-A.wav', a], ['hat-B.wav', b]]) {
    if (samples.some(value => !Number.isFinite(value) || Math.abs(value) >= 5)) {
        throw new Error('Cannot encode ' + filename + ' within the audio rails.');
    }
    const wav = encodeWav([samples], [samples], sampleRate);
    await writeFile(join(directory, filename), new Uint8Array(await wav.arrayBuffer()));
}
console.log('Hard-edge control matched all ' + length + ' shipping samples.');
console.log('B gain to match whole-phrase RMS: ' + (20 * Math.log10(gainB)).toFixed(3) + ' dB.');
