// Run with Node 22. Optional argument writes two RMS-matched stereo audition sets.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cpus } from 'node:os';
import drone from '../../src/js/modules/drone-voice/index.js';
import ensemble from '../../src/js/modules/ensemble-vco/index.js';
import pluck from '../../src/js/modules/pluck/index.js';
import resbank from '../../src/js/modules/resbank/index.js';
import wave from '../../src/js/modules/wavetable/index.js';
import { createRealFft } from '../../src/js/utils/fft.js';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';

const options = { sampleRate: 48000, bufferSize: 128 };
const blocksPerSecond = options.sampleRate / options.bufferSize;
const rms = data => Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
const dB = ratio => 20 * Math.log10(Math.max(1e-12, ratio));
const round = x => Number(x.toFixed(6));

function stress(module, params, port, drive, id) {
    const dsp = module.createDSP(options);
    Object.assign(dsp.params, params);
    const times = [];
    let sum = 0, squares = 0, peak = 0, lastMean = 0, maxDrift = 0, steadyPitch = 0;
    let railSamples = 0;
    for (let b = 0; b < 60 * blocksPerSecond; b++) {
        drive(dsp, b / blocksPerSecond, b);
        const begin = performance.now();
        dsp.process();
        if (b >= blocksPerSecond) times.push((performance.now() - begin) * 1000);
        if (module === ensemble) {
            const pitches = dsp.getVoiceFrequencies();
            if (b === 0) steadyPitch = pitches[0];
            for (const pitch of pitches) maxDrift = Math.max(maxDrift, Math.abs(1200 * Math.log2(pitch / steadyPitch)));
        }
        for (const v of dsp.outputs[port]) {
            if (!Number.isFinite(v) || Math.abs(v) > 5) throw Error(id + ' exceeded audio contract');
            peak = Math.max(peak, Math.abs(v));
            if (Math.abs(v) >= 4.99) railSamples++;
            sum += v;
            squares += v * v;
            if (b >= 59 * blocksPerSecond) lastMean += v;
        }
    }
    times.sort((a, b) => a - b);
    const n = options.sampleRate * 60;
    const result = {
        id, rmsV: round(Math.sqrt(squares / n)), peakV: round(peak), meanV: round(sum / n),
        finalMeanV: round(lastMean / options.sampleRate), railFraction: round(railSamples / n),
        nodeUsP50: round(times[Math.floor(times.length * 0.5)]),
        nodeUsP95: round(times[Math.floor(times.length * 0.95)]),
        nodeUsP99: round(times[Math.floor(times.length * 0.99)])
    };
    if (module === ensemble) result.maxPitchExcursionCents = round(maxDrift);
    console.log(result);
}

console.log(process.version, cpus()[0].model, options);
for (const engine of [0, 1]) {
    for (const feedback of [-1, 1]) {
        stress(drone, { engine, feedback, form: 1, time: 1, spread: 1, tone: 1, level: 1, mix: 1 },
            'outL', (d, t) => {
                d.params.scan = Math.min(1, t / 30);
                d.params.source = t < 32 ? 1 : 0;
                d.inputs.inL.fill(t > 32 && t < 58 ? -0.1 : 0);
            }, 'DRONE ' + engine + ' feedback ' + feedback);
    }
}
stress(ensemble, { wave: 1, spread: 0, detune: 0, oscillatorCount: 16, drift: 1, warp: 1, crossFm: 0.7 },
    'mono', () => {}, 'ENSEMBLE full drift');
stress(pluck, { mode: 1, pitch: Math.log2(73.416 / 55) / 5, pressure: 1, decay: 0.3 }, 'out',
    (d, t) => d.inputs.trigger.fill(t < 50 ? 10 : 0), 'PLUCK held D2');
for (const model of [0, 1, 2]) {
    stress(resbank, { model, polyphony: 2, frequency: 0, damping: 1, brightness: 1 },
        'mix', (d, t, b) => {
            if (b === 0) { d.onInputConnected('strum'); d.onInputConnected('audio'); }
            d.inputs.strum[0] = t < 30 && b % 72 === 0 ? 10 : 0;
            d.inputs.audio.fill(t < 45 ? 0.02 : 0);
            if (d.inputs.strum[0]) d.inputs.audio[0] += 5;
        }, 'RESBANK 4 voices model ' + model);
}
stress(wave, { collection: 1, level: 1, fmAmt: 1, coarse: 0.86 }, 'out', (d, t, b) => {
    d.params.bank = Math.floor(t / 12);
    for (let i = 0; i < options.bufferSize; i++) {
        const sec = (b * options.bufferSize + i) / options.sampleRate;
        d.inputs.fm[i] = 5 * Math.sin(2 * Math.PI * 381 * sec);
        d.inputs.position[i] = 5 * Math.sin(2 * Math.PI * 53 * sec);
        d.inputs.sync[i] = 5 * Math.sin(2 * Math.PI * 743 * sec);
    }
}, 'WAVE modulated Studio banks');

// Coherent high tone. Mask Hann main lobes of DC and all valid harmonics.
const size = 8192, bin = 1103, hz = bin * options.sampleRate / size;
function spectral(module, params, port) {
    const dsp = module.createDSP({ ...options, bufferSize: size });
    Object.assign(dsp.params, params);
    for (let b = 0; b < 5; b++) dsp.process();
    const spec = new Float32Array(size / 2);
    createRealFft({ size, floorDb: -160 }).analyzeCircular(dsp.outputs[port], 0, spec);
    let spur = -Infinity;
    for (let k = 4; k < spec.length; k++) {
        if (Math.abs(k - Math.round(k / bin) * bin) > 3) spur = Math.max(spur, spec[k]);
    }
    return round(spur - spec[bin]);
}
console.log('High-note nonharmonic peak (dBc)', {
    wave: Array.from({ length: 5 }, (_, bank) => spectral(wave, {
        collection: 1, bank, position: 0.7, coarse: Math.log(hz / 10) / Math.log(1000)
    }, 'out')),
    brass: spectral(ensemble, {
        wave: 1, oscillatorCount: 1, root: Math.log2(hz / 16 / 27.5) / 4, pitch: 2
    }, 'mono')
});

async function auditionSet(directory, entries) {
    const renders = [];
    for (const [name, module, params, drive, ports] of entries) {
        const dsp = module.createDSP(options);
        Object.assign(dsp.params, params);
        const channels = ports.map(() => new Float32Array(8 * options.sampleRate));
        for (let b = 0; b < 8 * blocksPerSecond; b++) {
            drive(dsp, b / blocksPerSecond);
            dsp.process();
            channels.forEach((c, i) => c.set(dsp.outputs[ports[i]], b * options.bufferSize));
        }
        const power = Math.hypot(rms(channels[0]), rms(channels[1])) / Math.SQRT2;
        renders.push({ name, channels, power });
    }
    const target = Math.min(...renders.map(r => r.power), 0.7);
    for (const { name, channels, power } of renders) {
        const gain = target / power;
        for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= gain;
        const wav = encodeWav([channels[0]], [channels[1]], options.sampleRate);
        await writeFile(join(directory, name + '.wav'), new Uint8Array(await wav.arrayBuffer()));
        console.log(name, 'matched gain dB', round(dB(gain)));
    }
}

if (process.argv[2]) {
    const directory = process.argv[2];
    await mkdir(directory, { recursive: true });
    await auditionSet(directory, [0, 1].map(engine => [
        engine ? 'metal' : 'swarm', drone, { engine, seed: 11, root: 0.433, feedback: 0.8, mix: 0.6 },
        (d, t) => { d.params.scan = Math.min(1, t / 6); d.inputs.levelCv.fill(t < 6 ? 5 : 0); }, ['outL', 'outR']
    ]));
    await auditionSet(directory, [[0, 0], [1, 0], [1, 1]].map(([wave, drift]) => [
        'ensemble-' + wave + '-' + drift, ensemble,
        { wave, drift, oscillatorCount: 6, scale: 1, scaleGroup: 1, spread: 0.9, crossfade: 0, detune: 0.16 },
        () => {}, ['outA', 'outB']
    ]));
}
