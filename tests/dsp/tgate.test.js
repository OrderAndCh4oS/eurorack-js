import { describe, expect, it } from 'vitest';
import tgate from '../../src/js/modules/tgate/index.js';

const rate = 48000;
function measure(params, input, key, length = rate / 2, sampleRate = rate) {
    const d = tgate.createDSP({ sampleRate, bufferSize: 128 });
    Object.assign(d.params, params);
    if (key) d.onInputConnected('key');
    const a = new Float32Array(length),
        g = new Float32Array(length);
    for (let at = 0; at < length; at += 128) {
        for (let i = 0; i < 128; i++) {
            d.inputs.in[i] = input(at + i);
            d.inputs.key[i] = key?.(at + i) ?? 0;
        }
        d.process();
        a.set(d.outputs.out.subarray(0, Math.min(128, length - at)), at);
        g.set(d.outputs.gateOut.subarray(0, Math.min(128, length - at)), at);
    }
    return { a, g, d };
}
const tone = (i) => 0.6 * Math.sin((2 * Math.PI * 1000 * i) / rate);
const square = (i) => (i < 4800 ? 5 : 0);
const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
describe('Transient Gate', () => {
    it('keys only the detector, distinguishes a patched silent key, and resumes internal sensing', () => {
        const quiet = measure({}, () => 0, square),
            patched = measure({ threshold: -35 }, tone, () => 0),
            inside = measure({ threshold: -35 }, tone);
        expect(quiet.a.every((v) => v === 0)).toBe(true);
        expect(Math.max(...quiet.g)).toBe(10);
        expect(patched.g.every((v) => v === 0)).toBe(true);
        expect(Math.max(...inside.g)).toBe(10);
        patched.d.onInputDisconnected('key');
        patched.d.inputs.in.fill(1);
        patched.d.process();
        expect(patched.d.outputs.gateOut[127]).toBe(10);
        expect(patched.d.leds.open).toBe(1);
    });
    it('defines gate depth in decibels and hold/release in milliseconds', () => {
        const closed = (range) => rms(measure({ range, punch: 0 }, tone, () => 0).a.slice(-4096));
        expect(closed(-60) / closed(0)).toBeCloseTo(0.001, 5);
        const a = measure({ hold: 1, release: 10, punch: 0 }, tone, square);
        const b = measure({ hold: 120, release: 10, punch: 0 }, tone, square);
        const cut = (g) => g.findIndex((v, i) => i > 100 && v === 0);
        expect((cut(b.g) - cut(a.g)) / 48).toBeCloseTo(119, 0);
        const slow = measure({ hold: 1, release: 500, punch: 0 }, tone, square);
        expect(rms(slow.a.slice(12000, 14000))).toBeGreaterThan(5 * rms(a.a.slice(12000, 14000)));
        expect(b.g.every((x) => x === 0 || x === 10)).toBe(true);
    });
    it('adds an early 2–15 ms punch with settled sustained gain independent of the setting', () => {
        const clean = measure({ punch: 0 }, tone, () => 5, 6000).a;
        for (const punch of [0.08, 1]) {
            const hit = measure({ punch }, tone, () => 5, 6000).a;
            const delta = hit.map((v, i) => Math.abs(v - clean[i]));
            expect(Math.max(...delta.slice(4, 75))).toBeGreaterThan(0.002);
            if (punch === 1) expect(Math.max(...delta.slice(320, 430))).toBeGreaterThan(0.003);
            expect(Math.max(...delta.slice(1024))).toBeLessThan(0.002);
        }
    });
    it('smooths the audio edge, blocks sustained DC, remains finite near constant inputs, and resets', () => {
        const result = measure(
            { threshold: -40, range: -60, punch: 1, hold: 1, release: 10 },
            () => 5,
            (i) => (i >= 250 && i < 130000 ? 5 : 0),
            rate * 3
        );
        const { a, d } = result;
        expect(Math.abs(a[250] - a[249])).toBeLessThan(0.8);
        expect(rms(a.slice(rate * 2, rate * 2 + 100))).toBeLessThan(0.002);
        expect(a.every((v) => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
        const out = d.outputs.out;
        d.inputs.in.fill(Infinity);
        d.inputs.key.fill(NaN);
        d.process();
        expect(d.outputs.out.every(Number.isFinite)).toBe(true);
        d.reset();
        expect(d.outputs.out).toBe(out);
        expect(out.every((v) => v === 0)).toBe(true);
        expect(d.leds.open).toBe(0);
    });
});

it('removes DC from the emitted signal even when a sustained asymmetric waveform hits a rail', () => {
    const d = measure(
        { punch: 0, range: 0 },
        (i) => (i % 48 < 8 ? -5 : 5),
        () => 5,
        rate
    );
    const tail = d.a.subarray(rate * 0.75);
    expect(Math.abs(tail.reduce((sum, v) => sum + v, 0) / tail.length)).toBeLessThan(0.002);
});

it('attenuates the aliased third harmonic of a hot 15 kHz tone with the oversampled knee', () => {
    const tone = (i) => 5 * Math.sin((2 * Math.PI * 15000 * i) / rate);
    const gated = measure({ punch: 0, range: 0 }, tone, () => 5, 9600).a;
    const direct = gated.map((_, i) => {
        const x = tone(i),
            u = Math.max(0, Math.abs(x) - 2.5);
        return u ? Math.sign(x) * (2.5 + u - (u * u) / 10) : x;
    });
    function reflected(buffer) {
        let a = 0,
            b = 0;
        for (let i = 4800; i < buffer.length; i++) {
            const phase = (2 * Math.PI * 3000 * i) / rate;
            a += buffer[i] * Math.cos(phase);
            b += buffer[i] * Math.sin(phase);
        }
        return (2 * Math.hypot(a, b)) / 4800;
    }
    expect(reflected(direct)).toBeGreaterThan(0.1);
    expect(reflected(gated)).toBeLessThan(0.3 * reflected(direct));
});

it('preserves bright low-level audio at unity and keeps key timing sample accurate', () => {
    const params = { range: 0, punch: 0, threshold: -60 };
    for (const hz of [1000, 8000, 12000, 16000, 20000]) {
        const response = measure(
            params,
            (i) => Math.sin((2 * Math.PI * hz * i) / rate),
            () => 5,
            9600
        );
        const gain = 20 * Math.log10(rms(response.a.subarray(4800)) * Math.SQRT2);
        expect(Math.abs(gain), String(hz)).toBeLessThan(0.05);
    }
    const impulse = measure(
        params,
        (i) => (i === 127 ? 1 : 0),
        (i) => (i === 127 ? 5 : 0),
        384
    );
    expect(impulse.g.findIndex((v) => v === 10)).toBe(127);
    expect(impulse.a.indexOf(Math.max(...impulse.a))).toBe(127 + 42);
});

it('keeps audible folded products of a 5 V, 15 kHz sustained tone below −60 dBc', () => {
    const output = measure(
        { range: 0, punch: 0 },
        (i) => 5 * Math.sin((2 * Math.PI * 15000 * i) / rate),
        () => 5,
        9600
    ).a.subarray(4800);
    function line(hz) {
        let re = 0,
            im = 0;
        for (let i = 0; i < output.length; i++) {
            const phase = (2 * Math.PI * hz * i) / rate;
            re += output[i] * Math.cos(phase);
            im += output[i] * Math.sin(phase);
        }
        return Math.hypot(re, im);
    }
    const spur = Math.max(...[3000, 6000, 9000, 12000, 18000].map(line));
    expect(20 * Math.log10(spur / line(15000))).toBeLessThan(-60);
});

it.each([44100, 48000, 96000])('suppresses full-scale 15 kHz punch aliases at %i Hz', (sampleRate) => {
    const start = Math.round(0.1 * sampleRate);
    const frames = Math.round(0.004 * sampleRate);
    const delay = sampleRate >= 88200 ? 36 : 42;
    const fundamental = 15000;
    const response = measure(
        { punch: 1, range: 0 },
        (i) => 5 * Math.sin((2 * Math.PI * fundamental * i) / sampleRate),
        (i) => (i >= start ? 5 : 0),
        start + delay + Math.ceil(0.02 * sampleRate),
        sampleRate
    ).a;
    for (const time of [0.0005, 0.004, 0.01]) {
        const first = start + delay + Math.round(time * sampleRate);
        function amplitude(hz) {
            let re = 0,
                im = 0;
            for (let i = 0; i < frames; i++) {
                const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frames);
                const sample = window * response[first + i];
                const phase = (2 * Math.PI * hz * i) / sampleRate;
                re += sample * Math.cos(phase);
                im += sample * Math.sin(phase);
            }
            return Math.hypot(re, im);
        }
        const carrier = amplitude(fundamental);
        let largest = 0;
        for (let harmonic = 3; harmonic <= 29; harmonic += 2) {
            const hz = Math.abs(((harmonic * fundamental + sampleRate / 2) % sampleRate) - sampleRate / 2);
            if (hz > 0 && hz < 20000 && Math.abs(hz - fundamental) > 2000)
                largest = Math.max(largest, amplitude(hz));
        }
        expect(20 * Math.log10(largest / carrier)).toBeLessThan(-60);
    }
});

it('sets the output DC-blocker corner to 10 Hz', () => {
    const { a } = measure(
        { range: 0, punch: 0 },
        (i) => Math.sin((2 * Math.PI * 10 * i) / rate),
        () => 5,
        2 * rate
    );
    let power = 0;
    for (let i = rate; i < a.length; i++) power += a[i] * a[i];
    expect(10 * Math.log10((2 * power) / rate)).toBeCloseTo(-3.01, 1);
});
