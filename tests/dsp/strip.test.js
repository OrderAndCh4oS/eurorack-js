import { describe, expect, it } from 'vitest';
import strip from '../../src/js/modules/strip/index.js';
import {
    rate,
    render,
    project,
    rms,
    db,
    foldedSpur,
    stress,
    intermodulation
} from '../measurements/channel-tone.js';
const mid = (hz) => Math.log(hz / 150) / Math.log(4000 / 150);
function change(params, hz) {
    return db(rms(render(strip, params, hz, 0.1)) / rms(render(strip, {}, hz, 0.1)));
}
describe('STRIP console channel', () => {
    it('tracks 80 Hz / 8 kHz shelf centers, boost/cut reciprocity and the intended mid', () => {
        for (const [id, hz] of [
            ['low', 80],
            ['high', 8000]
        ]) {
            for (const sign of [-1, 1]) expect(change({ [id]: 12 * sign }, hz)).toBeCloseTo(6 * sign, 1);
        }
        expect(change({ low: 12 }, 4000)).toBeLessThan(0.05);
        expect(change({ high: 12 }, 100)).toBeLessThan(0.05);
        for (const sign of [-1, 1])
            expect(change({ midGain: 12 * sign, midFreq: mid(350) }, 350)).toBeCloseTo(12 * sign, 1);
        const wide = change({ midGain: 3, midFreq: mid(350) }, 700) / 3;
        const narrow = change({ midGain: 12, midFreq: mid(350) }, 700) / 12;
        expect(wide).toBeGreaterThan(narrow + 0.09);
    });
    it('has a 12 dB/oct rumble cut, logarithmic sweep, and a one-volt octave CV', () => {
        const slope = change({ hpf: 300 }, 50) - change({ hpf: 300 }, 100);
        expect(slope).toBeGreaterThan(-12.6);
        expect(slope).toBeLessThan(-11);
        const byCV = render(strip, { midFreq: mid(350), midGain: -12 }, 700, 0.1, (d) =>
            d.inputs.midFreqCV.fill(1)
        );
        const byKnob = render(strip, { midFreq: mid(700), midGain: -12 }, 700, 0.1);
        expect(rms(byCV)).toBeCloseTo(rms(byKnob), 6);
    });
    it('spans clean trim to compensated color and keeps high-frequency foldback below −60 dBc', () => {
        const clean = render(strip, { gain: 0.45 }),
            hot = render(strip, { gain: 1 });
        expect(rms(render(strip, { gain: 0 }))).toBeLessThan(0.5 * rms(clean));
        expect(project(clean, 3000)).toBeLessThan(0.0001);
        expect(project(hot, 3000)).toBeGreaterThan(0.08);
        expect(Math.abs(db(rms(hot) / rms(clean)))).toBeLessThan(1.3);
        expect(render(strip, { gain: 0 }, 1000, 2, (d) => d.inputs.gainCV.fill(5))).toEqual(hot);
        for (const volts of [2, 5])
            expect(foldedSpur(render(strip, { gain: 1 }, 10000, volts))).toBeLessThan(-60);
    });
    it('recovers from nonfinite input, indicates peak and resets to silence', () => {
        const dsp = strip.createDSP({ sampleRate: rate, bufferSize: 128 });
        dsp.inputs.in.fill(3);
        dsp.inputs.in[8] = NaN;
        dsp.process();
        expect(dsp.outputs.out.every(Number.isFinite)).toBe(true);
        expect(dsp.leds.peak).toBeGreaterThan(0);
        dsp.reset();
        dsp.process();
        expect(rms(dsp.outputs.out)).toBe(0);
        expect(dsp.leds.peak).toBe(0);
    });
    it('keeps full-EQ external feedback finite across one minute with centered bass at the rails', () => {
        const { max, mean, meanRight, railFraction } = stress(strip, {
            gain: 1,
            low: 12,
            midGain: 12,
            midFreq: 0,
            high: 12
        });
        expect(max).toBeLessThanOrEqual(5);
        expect(Math.abs(mean)).toBeLessThan(0.002);
        expect(Math.abs(meanRight)).toBeLessThan(0.002);
        expect(railFraction).toBeGreaterThan(0.1);
    }, 30000);
});

it('slews the EQ and gain on a ringing note', () => {
    const a = strip.createDSP({ sampleRate: rate, bufferSize: 128 }),
        b = strip.createDSP({ sampleRate: rate, bufferSize: 128 });
    for (let block = 0; block < 80; block++) {
        for (let i = 0; i < 128; i++)
            a.inputs.in[i] = b.inputs.in[i] = 2 * Math.cos((2 * Math.PI * 350 * (block * 128 + i)) / rate);
        if (block === 60) Object.assign(a.params, { midGain: -12, gain: 1 });
        a.process();
        b.process();
        if (block === 60) expect(Math.abs(a.outputs.out[0] - b.outputs.out[0])).toBeLessThan(0.02);
    }
    expect(rms(a.outputs.out)).toBeLessThan(0.65 * rms(b.outputs.out));
});

it.each([-5, 5])('rejects DC at %i V with boosted EQ', (volts) => {
    const dsp = strip.createDSP({ sampleRate: rate, bufferSize: 480 });
    Object.assign(dsp.params, { gain: 1, low: 12, midGain: 12, high: 12 });
    dsp.inputs.in.fill(volts);
    for (let b = 0; b < 100; b++) dsp.process();
    expect(Math.max(...dsp.outputs.out.map(Math.abs))).toBeLessThan(0.002);
});

it('preserves wanted preamp intermodulation against 8× and 16× references', () => {
    const p = { gain: 1 };
    const direct = intermodulation(strip, p, 1),
        ref8 = intermodulation(strip, p, 8),
        ref16 = intermodulation(strip, p, 16);
    for (let i = 0; i < 2; i++) {
        expect(Math.abs(ref8[i] - ref16[i])).toBeLessThan(0.04);
        expect(Math.abs(direct[i] - ref16[i])).toBeLessThan(1.1);
    }
});

it.each([0, 0.45, 1])('keeps the impulse peak aligned through gain %f', (gain) => {
    const dsp = strip.createDSP({ sampleRate: rate, bufferSize: 128 });
    dsp.params.gain = gain;
    dsp.inputs.in[0] = 0.01;
    dsp.process();
    expect(dsp.outputs.out.indexOf(Math.max(...dsp.outputs.out))).toBe(24);
});

it.each([700, 900, 1200, 2400])(
    'decays after an impulse under continuous full-scale %i Hz mid-frequency switching',
    (hz) => {
        const frames = 128,
            dsp = strip.createDSP({ sampleRate: rate, bufferSize: frames });
        Object.assign(dsp.params, { midGain: 12, midFreq: 0.5 });
        let peak = 0,
            tailPeak = 0,
            subnormals = 0;
        for (let block = 0; block < (2 * rate) / frames; block++) {
            const start = block * frames;
            dsp.inputs.in.fill(0);
            if (start === 0) dsp.inputs.in[0] = 1;
            for (let i = 0; i < frames; i++)
                dsp.inputs.midFreqCV[i] = Math.floor((2 * hz * (start + i)) / rate) % 2 ? 5 : -5;
            dsp.process();
            for (const v of dsp.outputs.out) {
                peak = Math.max(peak, Math.abs(v));
                if (start >= rate) tailPeak = Math.max(tailPeak, Math.abs(v));
                if (v !== 0 && Math.abs(v) < 2 ** -126) subnormals++;
            }
        }
        expect(peak).toBeLessThan(3);
        expect(tailPeak).toBeLessThan(0.00001);
        expect(subnormals).toBe(0);
        dsp.inputs.in[0] = 1;
        dsp.process();
        expect(Math.max(...dsp.outputs.out)).toBeGreaterThan(0.2);
    }
);
