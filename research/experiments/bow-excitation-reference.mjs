// Compare two exciters in precisely the shipping delay lines. Only the friction
// term in the offline copy is replaced. Pass a directory for an RMS-matched pair.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import pluck from '../../src/js/modules/pluck/index.js';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';

const sourceUrl = new URL('../../src/js/modules/pluck/index.js', import.meta.url);
const source = await readFile(sourceUrl, 'utf8');
const forceTerm = 'const force = relative * friction;';
if (!source.includes(forceTerm)) throw Error('Check the reference against the current bow junction');
const noiseModule = source
    .replaceAll(/from '([^']+)'/g, (_, path) => "from '" + new URL(path, sourceUrl).href + "'")
    .replace('let lastTrigger = 0;', 'let noiseFilter = 0; let lastTrigger = 0;')
    .replace(forceTerm, `
        noiseFilter += 0.08 * (randomBipolar() - noiseFilter);
        const force = touching ? noiseFilter * pressure * 0.12 : 0;`);
const noise = (await import('data:text/javascript;base64,' + Buffer.from(noiseModule).toString('base64'))).default;
const sampleRate = 48000, bufferSize = 128;
const rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
function render(def, hz, pressure) {
    const dsp = def.createDSP({ sampleRate, bufferSize });
    Object.assign(dsp.params, { pitch: 0, mode: 1, pressure, decay: 0.25 });
    dsp.inputs.vOct.fill(Math.log2(hz / 55));
    const audio = new Float32Array(5 * sampleRate);
    for (let start = 0; start < audio.length; start += bufferSize) {
        dsp.inputs.trigger.fill(start < 3 * sampleRate ? 10 : 0);
        dsp.process();
        audio.set(dsp.outputs.out, start);
    }
    return audio;
}

function analyze(audio, hz) {
    const signal = audio.slice(sampleRate, 2 * sampleRate);
    const period = sampleRate / hz, n = 4096;
    function correlation(lag) {
        let sum = 0, xPow = 0, yPow = 0;
        for (let i = 0; i < n; i++) {
            sum += signal[i] * signal[i + lag];
            xPow += signal[i] ** 2; yPow += signal[i + lag] ** 2;
        }
        return sum / Math.sqrt(xPow * yPow);
    }
    let peak = -1, best = Math.round(period);
    for (let lag = Math.floor(0.9 * period); lag <= Math.ceil(1.1 * period); lag++) {
        const r = correlation(lag);
        if (r > peak) { peak = r; best = lag; }
    }
    const a = correlation(best - 1), c = correlation(best + 1);
    const vertex = best + 0.5 * (a - c) / (a - 2 * peak + c);
    return {
        sustainRmsV: rms(signal).toFixed(4), releaseRmsV: rms(audio.slice(-sampleRate / 4)).toFixed(6),
        periodCorrelation: peak.toFixed(4), cents: (1200 * Math.log2(period / vertex)).toFixed(2)
    };
}

const d2 = 73.416;
for (const hz of [20, d2, 440, 1760]) {
    for (const pressure of [0.25, 0.55, 1]) {
        const audio = render(pluck, hz, pressure);
        console.log('Bowed', hz, pressure, analyze(audio, hz));
    }
}
const bow = render(pluck, d2, 0.55), hiss = render(noise, d2, 0.55);
console.log('Filtered-noise reference', analyze(hiss, d2));
if (process.argv[2]) {
    const target = Math.min(rms(bow), rms(hiss), 0.7);
    await mkdir(process.argv[2], { recursive: true });
    for (const [name, samples] of [['bow-friction', bow], ['bow-noise', hiss]]) {
        const gain = target / rms(samples);
        for (let i = 0; i < samples.length; i++) samples[i] *= gain;
        const data = encodeWav([samples], [samples], sampleRate);
        await writeFile(join(process.argv[2], name + '.wav'), new Uint8Array(await data.arrayBuffer()));
        console.log(name, 'matched gain dB', (20 * Math.log10(gain)).toFixed(3));
    }
}
