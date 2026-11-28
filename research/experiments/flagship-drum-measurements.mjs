// Run with Node 22; an optional output directory receives the listening takes.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import bd9 from '../../src/js/modules/bd9/index.js';
import clap from '../../src/js/modules/clap/index.js';
import snarePro from '../../src/js/modules/snare-pro/index.js';
import kick from '../../src/js/modules/kick/index.js';
import snare from '../../src/js/modules/snare/index.js';
import { drumOutput } from '../../src/js/modules/drum-synthesis.js';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';

const sampleRate = 48000,
    bufferSize = 128;
const options = { sampleRate, bufferSize };
const stressCases = [
    [bd9, 'body', 0],
    [clap, 'tight', 0],
    [clap, 'snappy', 1],
    [clap, 'wide', 2],
    [snarePro, 'head', 0],
    [snarePro, 'rim', 0],
    [snarePro, 'combined', 0],
];
const round = (x) => Number(x.toFixed(6));

function stress(module, articulation, mode) {
    const voice = module.createDSP(options);
    for (const knob of module.ui.knobs) voice.params[knob.param] = 1;
    if ('mode' in voice.params) voice.params.mode = mode;
    let peak = 0,
        rail = 0,
        energy = 0,
        sum = 0,
        lateMean = 0,
        lastPeak = 0;
    const times = [];
    const strokeSpacing = 2399;
    for (let block = 0; block < (68 * sampleRate) / bufferSize; block++) {
        const start = block * bufferSize;
        for (let i = 0; i < bufferSize; i++) {
            const frame = start + i;
            const pulse = frame < 60 * sampleRate && frame % strokeSpacing < 8 ? 10 : 0;
            voice.inputs.trig[i] = articulation === 'rim' ? 0 : pulse;
            if (voice.inputs.rimTrig) voice.inputs.rimTrig[i] = articulation === 'head' ? 0 : pulse;
            voice.inputs.vel[i] = Math.floor(frame / strokeSpacing) % 3 === 0 ? 2 : 10;
            const cv = 5 * Math.sin((2 * Math.PI * 4.3 * frame) / sampleRate);
            for (const port of module.ui.inputs)
                if (port.signal === 'cv' && port.id !== 'vel') voice.inputs[port.id][i] = cv;
        }
        const began = performance.now();
        voice.process();
        if (start >= sampleRate && start < 60 * sampleRate) times.push(1000 * (performance.now() - began));
        for (const output of Object.values(voice.outputs))
            for (const voltage of output) {
                if (!Number.isFinite(voltage) || Math.abs(voltage) > 5)
                    throw Error(module.id + ' exceeded voltage contract');
                if (start < 60 * sampleRate) {
                    peak = Math.max(peak, Math.abs(voltage));
                    energy += voltage * voltage;
                    sum += voltage;
                    if (Math.abs(voltage) >= 4.999) rail++;
                }
                if (start >= 67 * sampleRate) {
                    lateMean += voltage;
                    lastPeak = Math.max(lastPeak, Math.abs(voltage));
                }
            }
    }
    const channels = module.ui.outputs.length;
    times.sort((a, b) => a - b);
    const total = 60 * sampleRate * channels;
    console.log(
        'stress',
        module.id,
        articulation,
        JSON.stringify({
            peak: round(peak),
            rms: round(Math.sqrt(energy / total)),
            mean: round(sum / total),
            rail,
            recoveryMean: round(lateMean / (sampleRate * channels)),
            recoveryPeak: lastPeak,
            microseconds: [0.5, 0.95, 0.99].map((q) => round(times[Math.floor(q * times.length)])),
        }),
    );
}

function play(module, config, articulation, accents, seconds) {
    const voice = module.createDSP(options),
        frames = seconds * sampleRate;
    Object.assign(voice.params, config);
    const left = new Float32Array(frames),
        right = new Float32Array(frames);
    const port = voice.inputs.trigger ? 'trigger' : 'trig';
    for (let start = 0; start < frames; start += bufferSize) {
        for (let i = 0; i < bufferSize; i++) {
            const frame = start + i;
            const index = Math.floor(frame / 12000);
            const volume = accents[index % accents.length];
            const pulse = frame % 12000 < 100 && volume > 0 ? 10 : 0;
            const rim = articulation === 'mixed' && index % 4 === 3;
            voice.inputs[port][i] = rim ? 0 : pulse;
            if (voice.inputs.rimTrig) voice.inputs.rimTrig[i] = rim ? pulse : 0;
            voice.inputs.vel[i] = volume;
        }
        voice.process();
        const n = Math.min(bufferSize, frames - start);
        left.set((voice.outputs.out || voice.outputs.outL).subarray(0, n), start);
        right.set((voice.outputs.out || voice.outputs.outR).subarray(0, n), start);
    }
    return [left, right];
}

function dynamics(module) {
    for (const v of [2, 10]) {
        const [samples] = play(module, {}, 'head', [v], 1);
        let sum = 0,
            derivative = 0,
            attackPower = 0,
            peak = 0;
        for (let i = 0; i < 12000; i++) {
            const x = samples[i];
            sum += x * x;
            peak = Math.max(peak, Math.abs(x));
            if (i > 0 && i < 960) {
                derivative += (x - samples[i - 1]) ** 2;
                attackPower += x * x;
            }
        }
        console.log(
            'velocity',
            module.id,
            v,
            JSON.stringify({
                peak: round(peak),
                rms: round(Math.sqrt(sum / 12000)),
                attackSlopeDb: round(10 * Math.log10(derivative / attackPower)),
            }),
        );
    }
}

function alias() {
    for (const hz of [7000, 10000])
        for (const naive of [true, false]) {
            const n = 4800,
                period = new Float64Array(48),
                output = drumOutput(sampleRate);
            for (let i = 0; i < 2 * n; i++) {
                const x = 0.6 * Math.sin((2 * Math.PI * hz * i) / sampleRate);
                const y = naive ? (4 * x) / Math.sqrt(1 + 16 * x * x) : output.process(x, 1);
                if (i >= n) period[i % 48] += y;
            }
            const bins = Array.from({ length: 24 }, (_, k) => {
                let sin = 0,
                    cos = 0;
                for (let i = 0; i < 48; i++) {
                    const angle = (2 * Math.PI * (k + 1) * i) / 48;
                    sin += Math.sin(angle) * period[i];
                    cos += Math.cos(angle) * period[i];
                }
                return Math.hypot(sin, cos);
            });
            const worst = Math.max(...bins.filter((_, i) => ((i + 1) * 1000) % hz !== 0));
            console.log(
                'alias',
                hz,
                naive ? 'naive' : 'selected',
                round(20 * Math.log10(worst / bins[hz / 1000 - 1])),
            );
        }
}

async function audition(directory, group) {
    const takes = group.map(([id, module, config, articulation]) => {
        const channels = play(module, config, articulation, [10, 0, 7, 2, 10, 4, 0, 8], 4);
        let energy = 0,
            peak = 0;
        for (const ch of channels)
            for (const x of ch) {
                energy += x * x;
                peak = Math.max(peak, Math.abs(x));
            }
        return { id, channels, peak, rms: Math.sqrt(energy / (2 * 4 * sampleRate)) };
    });
    const target = Math.min(...takes.map((t) => t.rms));
    const safety = Math.min(1, 4.6 / Math.max(...takes.map((t) => (t.peak * target) / t.rms)));
    for (const { id, channels, rms } of takes) {
        const gain = (safety * target) / rms;
        for (const channel of channels) for (let i = 0; i < channel.length; i++) channel[i] *= gain;
        const wav = encodeWav([channels[0]], [channels[1]], sampleRate);
        await writeFile(join(directory, id + '.wav'), new Uint8Array(await wav.arrayBuffer()));
        console.log('audition', id, 'gain dB', round(20 * Math.log10(gain)));
    }
}

for (const item of stressCases) stress(...item);
for (const module of [bd9, clap, snarePro]) dynamics(module);
alias();
if (process.argv[2]) {
    const directory = process.argv[2];
    await mkdir(directory, { recursive: true });
    await audition(directory, [
        ['kick-beater', kick, { model: 1 }],
        ['bd9', bd9, {}],
    ]);
    await audition(directory, [
        ['snare-shell', snare, { model: 1 }],
        ['snare-pro', snarePro, {}],
    ]);
    await audition(directory, [['snare-pro-rims', snarePro, {}, 'mixed']]);
    await audition(
        directory,
        ['tight', 'snappy', 'wide'].map((name, mode) => ['clap-' + name, clap, { mode, spread: 0.65 }]),
    );
}
