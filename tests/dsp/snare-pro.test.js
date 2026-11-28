import { expect, it } from 'vitest';
import snare from '../../src/js/modules/snare-pro/index.js';
import { drumContract, render, rms } from './helpers/flagship-drums.js';

drumContract(snare, 'out');
it('articulates the rim independently, rings on simultaneous edges and separates wire decay from body', () => {
    const rim = render(snare, {}, {}, 'rimTrig').out;
    const head = render(snare).out;
    const both = snare.createDSP({ sampleRate: 48000, bufferSize: head.length });
    both.inputs.trig[0] = both.inputs.rimTrig[0] = 1;
    both.process();
    expect(rms(rim, 0, 1200)).toBeGreaterThan(0.1);
    expect(
        rms(
            both.outputs.out.map((v, i) => v - head[i]),
            0,
            960,
        ),
    ).toBeGreaterThan(0.05);
    expect(rms(rim, 7000, 10000)).toBeLessThan(0.02);
    expect(render(snare, { snappy: 0, wireDecay: 0 }).out).toEqual(
        render(snare, { snappy: 0, wireDecay: 1 }).out,
    );
    const long = render(snare, { snappy: 1, body: 0, wireDecay: 1 }).out;
    const short = render(snare, { snappy: 1, body: 0, wireDecay: 0 }).out;
    expect(rms(long, 6000, 11000)).toBeGreaterThan(3 * rms(short, 6000, 11000));
    expect(render(snare, { snappy: 0.4, wireDecay: 0.4 }, { snappyCV: 2, wireDecayCV: 2 }).out).toEqual(
        render(snare, { snappy: 0.8, wireDecay: 0.8 }).out,
    );
    expect(render(snare, {}, { tuneCV: 1 }).out).not.toEqual(head);
});

it('retains two pitched shell modes with a 1.55 frequency ratio after the pitch fall', () => {
    const settings = { tune: 0.5, snappy: 0, body: 1, drive: 0 };
    const data = render(snare, settings, { vel: 5 }).out;
    const frequency = 112 * 3 ** settings.tune;
    function bin(hz) {
        let real = 0,
            imaginary = 0;
        for (let i = 0; i < 4800; i++) {
            const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 4799);
            const phase = (2 * Math.PI * hz * i) / 48000;
            real += Math.cos(phase) * data[2400 + i] * window;
            imaginary += Math.sin(phase) * data[2400 + i] * window;
        }
        return Math.hypot(real, imaginary);
    }
    for (const mode of [frequency, 1.55 * frequency]) {
        expect(bin(mode)).toBeGreaterThan(12 * Math.max(bin(mode - 40), bin(mode + 40)));
    }
});
