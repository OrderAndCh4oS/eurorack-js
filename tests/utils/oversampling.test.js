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
