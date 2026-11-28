import { expect, it } from 'vitest';
import bd9 from '../../src/js/modules/bd9/index.js';
import { drumContract, render, rms } from './helpers/flagship-drums.js';

drumContract(bd9, 'out');
it('settles to the tuned note at 1 V/oct and independently adjusts body decay', () => {
    const p = { pitch: 0.5, decay: 1, click: 0, sweepAmt: 0, drive: 0 };
    function crossings(cv) {
        const a = render(bd9, p, { vOct: cv }).out;
        let n = 0;
        for (let i = 4801; i < 24000; i++) if (a[i] > 0 && a[i - 1] <= 0) n++;
        return n;
    }
    expect(crossings(0)).toBeCloseTo(22, -0.5);
    expect(crossings(1) / crossings(0)).toBeCloseTo(2, 1);
    const slow = render(bd9, { ...p, decay: 0.5 }, { decayCV: 2.5 }).out;
    expect(slow).toEqual(render(bd9, p).out);
    const short = render(bd9, { ...p, decay: 0 }).out;
    expect(rms(slow, 4800, 9600)).toBeGreaterThan(3 * rms(short, 4800, 9600));
    expect(render(bd9, { ...p, drive: 0.5 }, { driveCV: 2.5 }).out).toEqual(
        render(bd9, { ...p, drive: 1 }).out,
    );
});

it('places the maximum low-mid cut at 350 Hz', () => {
    const settings = { pitch: 0.5, click: 0, sweepAmt: 0, decay: 1, drive: 0 };
    const vOct = Math.log2(350 / (25 * 4.8 ** settings.pitch));
    const straight = render(bd9, { ...settings, scoop: 0 }, { vOct, vel: 1 }).out;
    const scooped = render(bd9, { ...settings, scoop: 1 }, { vOct, vel: 1 }).out;
    const gainDb = 20 * Math.log10(rms(scooped, 4800, 12000) / rms(straight, 4800, 12000));
    expect(gainDb).toBeGreaterThan(-9.1);
    expect(gainDb).toBeLessThan(-8.8);
});
