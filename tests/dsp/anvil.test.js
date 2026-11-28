import { describe, expect, it } from 'vitest';
import anvil from '../../src/js/modules/anvil/index.js';

const rate = 48000;
function render(
    params = {},
    cables = {},
    { hit = 0, length = 12288, dsp = anvil.createDSP({ sampleRate: rate, bufferSize: 128 }) } = {}
) {
    Object.assign(dsp.params, params);
    const out = new Float32Array(length);
    const block = dsp.outputs.out.length;
    for (let at = 0; at < length; at += block) {
        dsp.inputs.trig.fill(0);
        if (hit >= at && hit < at + block) dsp.inputs.trig[hit - at] = 1;
        for (const [key, value] of Object.entries(cables)) {
            for (let i = 0; i < block; i++)
                dsp.inputs[key][i] = typeof value === 'number' ? value : value(at + i);
        }
        dsp.process();
        out.set(dsp.outputs.out.subarray(0, Math.min(block, length - at)), at);
    }
    return out;
}
const rms = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
const difference = (a, b) => rms(a.map((x, i) => x - b[i]));
function amplitude(a, hz) {
    let re = 0,
        im = 0;
    for (let i = 0; i < a.length; i++) {
        const phase = (2 * Math.PI * hz * i) / rate;
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / a.length);
        re += w * a[i] * Math.cos(phase);
        im += w * a[i] * Math.sin(phase);
    }
    return (4 * Math.hypot(re, im)) / a.length;
}
describe('ANVIL', () => {
    it('starts silent and detects the inclusive 1 V edge once', () => {
        const d = anvil.createDSP({ bufferSize: 128, sampleRate: rate });
        expect(d.inputs.vel.every((v) => v === 10)).toBe(true);
        expect(rms(render({}, { trig: 0.999 }, { dsp: d }))).toBe(0);
        expect(rms(render({}, { trig: 1 }, { dsp: d }))).toBeGreaterThan(0.03);
        expect(rms(render({ decay: 0 }, { trig: 5 }, { length: rate, dsp: d }).slice(-100))).toBeLessThan(
            0.001
        );
    });
    it('resets phases and the repeatable noise exciter on every strike', () => {
        const p = { mode: 2, noise: 0.6, fold: 0.7, decay: 0.9 };
        const fresh = render(p, {}, { length: 4096 });
        const d = anvil.createDSP({ bufferSize: 128, sampleRate: rate });
        render(p, {}, { length: 2176, dsp: d });
        const repeat = render(p, {}, { length: 4096, dsp: d });
        // Phase and noise restart identically after the 0.8 ms splice.
        // The 10 Hz DC blocker rightly retains the previous hit's bias.
        const pole = Math.exp((-2 * Math.PI * 10) / rate);
        let bias = repeat[128] - fresh[128],
            error = 0;
        for (let i = 129; i < repeat.length; i++) {
            bias *= pole;
            error = Math.max(error, Math.abs(repeat[i] - fresh[i] - bias));
        }
        expect(error).toBeLessThan(1e-5);
        d.reset();
        expect(render(p, {}, { length: 4096, dsp: d })).toEqual(fresh);
        expect(render(p, { vel: 0 }).every((v) => v === 0)).toBe(true);
    });
    it('tracks 1 V/oct and makes a harder strike brighter after level matching', () => {
        const p = { mode: 0, pitch: 0.2, attack: 0, noise: 0, fold: 0, morph: 0, decay: 1, harm: 0.7 };
        const low = render(p, { vel: 2 }),
            high = render(p, { vel: 10 }),
            octave = render(p, { vOct: 1 });
        expect(rms(high)).toBeGreaterThan(2 * rms(low));
        const softRms = rms(low);
        const normalizedLow = low.map((v) => v / softRms);
        const factor = rms(high);
        expect(
            difference(
                normalizedLow,
                high.map((v) => v / factor)
            )
        ).toBeGreaterThan(0.08);
        expect(amplitude(octave, 130.81)).toBeGreaterThan(6 * amplitude(octave, 65.405));
    });
    it('gives each mode and each panel/CV control an audible range', () => {
        const p = { attack: 0.1, decay: 0.8, noise: 0.2, morph: 0.3, fold: 0.25, harm: 0.6 };
        const modes = [0, 1, 2].map((mode) => render({ ...p, mode }));
        for (let i = 0; i < 3; i++) expect(difference(modes[i], modes[(i + 1) % 3])).toBeGreaterThan(0.1);
        for (const key of ['attack', 'decay', 'morph', 'fold', 'harm', 'noise', 'pitch']) {
            expect(difference(render({ ...p, [key]: 0 }), render({ ...p, [key]: 1 })), key).toBeGreaterThan(
                0.03
            );
        }
        for (const key of ['morphCV', 'harmCV', 'foldCV', 'decayCV']) {
            expect(difference(render(p, { [key]: -5 }), render(p, { [key]: 5 })), key).toBeGreaterThan(0.03);
        }
    });
    it('bounds hot modulation, recovers after corrupted samples and fills stable buffers', () => {
        const d = anvil.createDSP({ sampleRate: rate, bufferSize: 128 });
        const inputs = { ...d.inputs },
            out = d.outputs.out;
        for (const port of Object.values(d.inputs)) port[11] = NaN;
        const a = render(
            { mode: 2, noise: 1, harm: 1, fold: 1 },
            { vOct: (i) => (i === 11 ? Infinity : 4) },
            { dsp: d }
        );
        expect(a.every((v) => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
        expect(rms(a)).toBeGreaterThan(0.02);
        d.reset();
        expect(d.outputs.out).toBe(out);
        expect(d.leds.active).toBe(0);
        for (const key of Object.keys(inputs)) expect(d.inputs[key]).toBe(inputs[key]);
    });
});

it('suppresses the reflected fifth of a folded 5.6 kHz strike', () => {
    const params = { pitch: 1, morph: 0, harm: 0, noise: 0, decay: 1, attack: 0 };
    const ports = { vOct: Math.log2(5600 / 1046.502261) };
    const clean = render({ ...params, fold: 0 }, ports, { length: 24576 });
    const shaped = render({ ...params, fold: 1 }, ports, { length: 24576 });
    const pointwise = clean.slice(8192, 16384).map((v) => 4.65 * Math.sin((8 * v) / 4.65));
    expect(amplitude(pointwise, 20000)).toBeGreaterThan(0.03);
    expect(amplitude(shaped.slice(8192, 16384), 20000)).toBeLessThan(0.15 * amplitude(pointwise, 20000));
});

it.each([20, 100])('removes the bias of phase-locked bass retriggers at %i Hz', (triggerHz) => {
    const dsp = anvil.createDSP({ sampleRate: 48000, bufferSize: 480 });
    Object.assign(dsp.params, {
        pitch: 0,
        mode: 0,
        morph: 0,
        harm: 0,
        noise: 0,
        fold: 0,
        attack: 0,
        decay: 1
    });
    const period = 48000 / triggerHz;
    let total = 0;
    for (let block = 0; block < 300; block++) {
        for (let i = 0; i < 480; i++) dsp.inputs.trig[i] = (block * 480 + i) % period < 240 ? 10 : 0;
        dsp.process();
        if (block >= 200) for (const x of dsp.outputs.out) total += x;
    }
    expect(Math.abs(total / 48000)).toBeLessThan(0.002);
});
