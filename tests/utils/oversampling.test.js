import { expect, it } from 'vitest';
import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../src/js/utils/oversampling.js';

it('has unity DC, integer roundtrip delay, and rejects the upper image', () => {
    const filter = createOversampler2x();
    const response = Array.from({length: 80}, (_, i) => {
        const even = filter.up(Number(i === 0));
        return filter.down(even, filter.odd);
    });
    expect(response.indexOf(Math.max(...response))).toBe(OVERSAMPLE_LATENCY);
    expect(response.reduce((sum, value) => sum + value)).toBeCloseTo(1, 10);
    filter.reset();
    let power = 0;
    for (let i = 0; i < 1024; i++) {
        const w = Math.PI * 0.75;
        const value = filter.down(Math.cos(w * 2 * i), Math.cos(w * (2 * i + 1)));
        if (i >= 128) power += value * value;
    }
    expect(power / 896).toBeLessThan(1e-7);
});

it('copies interpolation and decimation history and cursors without sharing subsequent writes', () => {
    const a = createOversampler2x(), b = createOversampler2x(), control = createOversampler2x();
    function tick(filter, sample) {
        const even = filter.up(sample);
        return filter.down(Math.tanh(even), Math.tanh(filter.odd));
    }
    for (let i = 0; i < 73; i++) {
        tick(a, Math.sin(i * .731));
        tick(control, Math.sin(i * .731));
    }
    b.copyFrom(a);
    expect(b.odd).toBe(a.odd);
    for (let i = 0; i < 90; i++) {
        const x = Math.cos(i * .211);
        const expected = tick(control, x);
        expect(tick(a, x)).toBe(expected);
        if (i < 35) expect(tick(b, x)).toBe(expected);
        else tick(b, -x);
    }
});

it('matches direct 49-tap convolution through ring wraps and nonlinear processing', () => {
    const taps = Array.from({length: 49}, (_, i) => {
        if (i === 24) return 0.5;
        if (i % 2 === 0) return 0;
        const angle = 2 * Math.PI * i / 48;
        return (0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle))
            * Math.sin(Math.PI * (i - 24) / 2) / (Math.PI * (i - 24));
    });
    const scale = 0.5 / (taps.reduce((a, b) => a + b, 0) - 0.5);
    for (let i = 1; i < taps.length; i += 2) taps[i] *= scale;
    const convolution = samples => taps.reduce((sum, tap, i) => sum + tap * (samples[samples.length - 1 - i] || 0), 0);
    const filter = createOversampler2x(), input = [], shaped = [];
    for (let i = 0; i < 170; i++) {
        const sample = Math.sin(i * .713) + Math.cos(i * 1.273);
        const even = filter.up(sample);
        input.push(2 * sample);
        const expectedEven = convolution(input);
        input.push(0);
        const expectedOdd = convolution(input);
        expect(even).toBeCloseTo(expectedEven, 12);
        expect(filter.odd).toBeCloseTo(expectedOdd, 12);
        shaped.push(Math.tanh(expectedEven));
        const expectedOutput = convolution(shaped);
        shaped.push(Math.tanh(expectedOdd));
        expect(filter.down(Math.tanh(even), Math.tanh(filter.odd))).toBeCloseTo(expectedOutput, 12);
    }
});
