// Rebuild the original factory performances. Times are in seconds, pitches in Hz.
// All sounds are synthesized here. No recordings or third-party sample data.
import { writeFileSync } from 'node:fs';

const sampleRate = 22050;
const tau = Math.PI * 2;
let seed = 0;
function noise() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
}

function hit(samples, start, duration, synth, gain = 1) {
    const count = Math.min(Math.round(duration * sampleRate), samples.length - start);
    for (let i = 0; i < count; i++) {
        const edge = Math.min(1, i / 6, (count - i - 1) / 48);
        samples[start + i] += gain * edge * synth(i / sampleRate);
    }
}

function breakbeat(samples, step) {
    const kicks = new Set([0, 3, 10, 16, 19, 26, 28]);
    const snares = new Set([4, 7, 9, 12, 15, 20, 23, 25, 28, 30, 31]);
    const starts = [];
    let last = 0;
    for (let i = 0; i < 32; i++) {
        const start = Math.round((i + (i % 2) * 0.065) * step);
        if (i % 2 === 0 || kicks.has(i) || snares.has(i)) starts.push(start);
        if (kicks.has(i)) hit(samples, start, 0.26, t =>
            Math.sin(tau * (48 * t + 1.5 * (1 - Math.exp(-60 * t)))) * Math.exp(-17 * t));
        if (snares.has(i)) {
            const ghost = i % 8 !== 4;
            let wire = 0;
            hit(samples, start, ghost ? 0.10 : 0.21, t => {
                wire += 0.65 * (noise() - wire);
                return 0.72 * wire * Math.exp(-24 * t) + 0.35 * Math.sin(tau * 191 * t) * Math.exp(-33 * t);
            }, ghost ? 0.37 : 1);
        }
        if (i % 2 === 0) hit(samples, start, i % 8 === 6 ? 0.12 : 0.045, t => {
            const n = noise();
            const air = n - last;
            last = n;
            return 0.20 * air * Math.exp(-(i % 8 === 6 ? 34 : 92) * t);
        });
    }
    return starts;
}

function makeKit(name, seconds, render) {
    seed = 0x952ce364;
    const samples = new Float64Array(Math.round(seconds * sampleRate));
    const starts = render(samples);
    // Each authored cut loops independently. A raised cosine removes its mean
    // without introducing either a step or a slope at the slice boundaries.
    for (let n = 0; n < starts.length; n++) {
        const start = starts[n], end = starts[n + 1] ?? samples.length;
        let sum = 0;
        for (let i = start; i < end; i++) sum += samples[i];
        const mean = sum / (end - start - 1);
        for (let i = start; i < end; i++) {
            samples[i] -= mean * (1 - Math.cos(tau * (i - start) / (end - start - 1)));
        }
    }
    let peak = 0;
    for (const value of samples) peak = Math.max(peak, Math.abs(value));
    const bytes = Buffer.alloc(samples.length * 2);
    for (let i = 0; i < samples.length; i++) bytes.writeInt16LE(Math.round(samples[i] * 27900 / peak), i * 2);
    return { name, sampleRate, starts, pcm: bytes.toString('base64') };
}

function eightHits(samples, play) {
    return Array.from({ length: 8 }, (_, i) => {
        const start = Math.floor(i * samples.length / 8);
        play(start, i);
        return start;
    });
}

const roots = [87.307, 130.813, 103.826, 155.563, 174.614, 207.652, 130.813, 87.307];
const kits = [
    makeKit('Dust break · 168 BPM', 8 * 60 / 168, a => breakbeat(a, sampleRate * 60 / (168 * 4))),
    makeKit('Foundry · F minor', 1.6, a => eightHits(a, (start, i) => {
        const ratios = [1, 2.756, 5.404, 8.933, 13.35];
        hit(a, start, 0.20, t => ratios.reduce((sum, r, n) => sum +
            Math.sin(tau * roots[i] * r * t) * Math.exp(-(9 + 10 * n) * t) / (1 + n * 0.45), 0) +
            noise() * 0.18 * Math.exp(-250 * t));
    })),
    makeKit('Room and wire', 1.92, a => eightHits(a, (start, i) => {
        let lp = 0;
        hit(a, start, 0.24, t => {
            const n = noise();
            lp += (0.15 + i * 0.055) * (n - lp);
            return lp * Math.exp(-(20 + i) * t) + 0.39 * Math.sin(tau * (133 + 15 * i) * t) * Math.exp(-36 * t);
        });
        // Three early reflections of this strike; the short final fade keeps cuts clean.
        const dry = a.slice(start, start + Math.round(0.16 * sampleRate));
        for (const [delay, gain] of [[0.014, 0.33], [0.028, -0.22], [0.043, 0.15]]) {
            const offset = start + Math.round(delay * sampleRate);
            for (let j = 0; j < dry.length && offset + j < a.length; j++) a[offset + j] += dry[j] * gain;
        }
    })),
    makeKit('Oxide loop · F', 2, a => {
        let floor = 0;
        hit(a, 0, 2, t => {
            floor = 0.86 * floor + 0.14 * noise();
            const wow = 0.65 * Math.sin(tau * 1.5 * t);
            return 0.28 * Math.sin(tau * 87.307 * t + wow) + 0.12 * Math.sin(tau * 174.614 * t + 2 * wow)
                + (0.4 + 0.24 * Math.sin(tau * 2 * t)) * floor;
        });
        return Array.from({ length: 8 }, (_, i) => Math.floor(i * a.length / 8));
    })
];
const header = '// Original 16-bit PCM. Regenerate with node scripts/build-sampler-kits.mjs.\n';
writeFileSync(new URL('../src/js/modules/slice-sampler/factory-kits.js', import.meta.url),
    header + 'export default ' + JSON.stringify(kits, null, 2) + ';\n');
