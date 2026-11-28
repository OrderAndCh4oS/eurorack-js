import { expect, it } from 'vitest';
import clap from '../../src/js/modules/clap/index.js';
import { drumContract, render, rms } from './helpers/flagship-drums.js';

drumContract(clap, 'outL');
it('schedules separated burst attacks and keeps a viable center in Wide/Slap', () => {
    for (const mode of [0, 1, 2]) {
        const { outL, outR } = render(clap, { mode, spread: 1, decay: 0.5 });
        for (let k = 1; k < (mode === 2 ? 4 : 3); k++) {
            const t = Math.round(0.028 * 48000 * k);
            expect(rms(outL, t, t + 200)).toBeGreaterThan(2 * rms(outL, t - 220, t - 20));
        }
        if (mode < 2) expect(outL).toEqual(outR);
        else {
            expect(rms(outL.map((v, i) => v - outR[i]))).toBeGreaterThan(0.08);
            expect(rms(outL.map((v, i) => 0.5 * (v + outR[i])))).toBeGreaterThan(0.65 * rms(outL));
        }
        expect(rms(outL, 5000, 8500)).toBeGreaterThan(0.003);
    }
    expect(render(clap, { tone: 0.4, decay: 0.4 }, { toneCV: 2, decayCV: 2 }).outL).toEqual(
        render(clap, { tone: 0.8, decay: 0.8 }).outL,
    );
});
