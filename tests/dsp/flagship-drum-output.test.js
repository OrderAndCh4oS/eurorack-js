import { expect, it } from 'vitest';
import { drumOutput } from '../../src/js/modules/drum-synthesis.js';

it.each([48000, 96000])('keeps the entire drive and DC tail before declaring silence at %i Hz', rate => {
    const output = drumOutput(rate);
    expect(output.silent).toBe(true);
    const impulse = () => Array.from({ length: 160 }, (_, frame) => output.process(frame === 0 ? 1 : 0, 0.8));
    const first = impulse();
    expect(first.some(v => Math.abs(v) > 0.1)).toBe(true);
    expect(output.silent).toBe(false);
    expect(Math.abs(output.process(0, 0.8))).toBeGreaterThan(0);
    for (let i = 0; i < rate; i++) output.process(0, 0.8);
    expect(output.silent).toBe(true);
    expect(impulse()).toEqual(first);
    output.reset();
    expect(output.silent).toBe(true);
});

it.each([44100, 48000, 96000])(
    'suppresses driven nonharmonic aliases across the audible band at %i Hz',
    (rate) => {
        const grid = rate === 44100 ? 100 : 1000;
        const period = rate / grid;
        for (const hz of [7000, 10000]) {
            const output = drumOutput(rate);
            const cycle = new Float64Array(period);
            for (let i = 0; i < (2 * rate) / 10; i++) {
                const voltage = output.process(0.6 * Math.sin((2 * Math.PI * hz * i) / rate), 1);
                if (i >= rate / 10) cycle[i % period] += voltage;
            }
            const bins = Array.from({ length: 20000 / grid }, (_, k) => {
                let real = 0,
                    imaginary = 0;
                for (let i = 0; i < period; i++) {
                    const phase = (2 * Math.PI * (k + 1) * i) / period;
                    real += Math.cos(phase) * cycle[i];
                    imaginary += Math.sin(phase) * cycle[i];
                }
                return Math.hypot(real, imaginary);
            });
            const spurs = bins.filter((_, k) => ((k + 1) * grid) % hz !== 0);
            expect(20 * Math.log10(Math.max(...spurs) / bins[hz / grid - 1])).toBeLessThan(-70);
        }
    },
);
