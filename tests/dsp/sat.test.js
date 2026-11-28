import { describe, expect, it } from 'vitest';
import sat from '../../src/js/modules/sat/index.js';

const sampleRate = 48000;
function render(params, hz = 1000, level = 2) {
    const dsp = sat.createDSP({ sampleRate, bufferSize: 960 });
    Object.assign(dsp.params, params);
    for (let block = 0; block < 30; block++) {
        for (let i = 0; i < 960; i++) dsp.inputs.inL[i] = level * Math.sin(2*Math.PI*hz*(block*960+i)/sampleRate);
        dsp.process();
    }
    return dsp.outputs.outL;
}
function harmonic(buffer, hz) {
    let x = 0, y = 0;
    for (let i = 0; i < buffer.length; i++) {
        const phase = 2*Math.PI*hz*i/sampleRate;
        x += buffer[i] * Math.cos(phase);
        y += buffer[i] * Math.sin(phase);
    }
    return 2 * Math.hypot(x,y) / buffer.length;
}
function rms(buffer) {
    return Math.sqrt(buffer.reduce((s,v) => s + v*v, 0) / buffer.length);
}

describe('SAT stereo saturation', () => {
    it('delays dry and wet to the same impulse center and applies final dry trim', () => {
        const dsp = sat.createDSP({ sampleRate, bufferSize: 256 });
        Object.assign(dsp.params, { mix: 0, output: -6 });
        dsp.inputs.inL[0] = 3;
        dsp.process();
        const latency = dsp.outputs.outL.findIndex(v => Math.abs(v) > 0.01);
        expect(latency).toBeGreaterThan(0);
        expect(dsp.outputs.outL[latency]).toBeCloseTo(3 * 10**(-6/20), 6);
        expect(dsp.outputs.outL).toEqual(dsp.outputs.outR);
        dsp.reset();
        Object.assign(dsp.params, { mix: 1, drive: 0, output: 0 });
        dsp.inputs.inL[0] = 1;
        dsp.process();
        expect(dsp.outputs.outL.indexOf(Math.max(...dsp.outputs.outL))).toBe(latency);
    });

    it.each([0,1,2])('calibrates nominal level for mode %s across drive and rejects driven DC', mode => {
        for (const drive of [0, 0.5, 1]) {
            const output = render({ mode, drive });
            expect(Math.abs(20*Math.log10(rms(output) / Math.SQRT2))).toBeLessThan(1.5);
        }
        for (const level of [-4,4]) {
            const dsp = sat.createDSP({ sampleRate, bufferSize: 480 });
            Object.assign(dsp.params, { mode, drive: 1, bias: 1 });
            dsp.inputs.inL.fill(level);
            for (let b = 0; b < 80; b++) dsp.process();
            expect(Math.max(...dsp.outputs.outL.map(Math.abs))).toBeLessThan(0.002);
        }
    });

    it('bias generates even harmonics and the anti-alias filter suppresses folded thirds', () => {
        const neutral = render({ drive: 1, bias: 0 });
        const biased = render({ drive: 1, bias: 1 });
        expect(harmonic(biased, 2000)).toBeGreaterThan(0.05 + harmonic(neutral, 2000));
        const high = render({ mode: 0, drive: 1 }, 10000, 3);
        expect(harmonic(high, 18000)).toBeLessThan(harmonic(high, 10000) * 0.006);
        expect(Math.abs(biased.reduce((s,v) => s+v,0)/biased.length)).toBeLessThan(0.002);
    });

    it('darkens tape highs, tightens overdrive bass and tilts Tone around the midrange', () => {
        expect(rms(render({ mode: 1 }, 10000))).toBeLessThan(rms(render({ mode: 0 }, 10000)) * 0.95);
        expect(rms(render({ mode: 2 }, 60))).toBeLessThan(rms(render({ mode: 0 }, 60)) * 0.9);
        expect(rms(render({ tone: 1 }, 8000))).toBeGreaterThan(rms(render({ tone: -1 }, 8000)) * 1.5);
    });

    it('keeps a patched silent right independent under drive, meters both channels and resets state', () => {
        const dsp = sat.createDSP({ sampleRate, bufferSize: 256 });
        dsp.onInputConnected('inR');
        for (const mode of [0,1,2]) {
            Object.assign(dsp.params, { mode, drive: 1, output: 6, bias: 1, tone: 1 });
            for (let i = 0; i < 256; i++) dsp.inputs.inL[i] = 12*Math.sin(i);
            dsp.process();
            expect(dsp.outputs.outR.every(v => v === 0)).toBe(true);
            expect(dsp.outputs.outL.every(v => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
            expect(dsp.leds.peak).toBeGreaterThan(0);
        }
        dsp.reset();
        dsp.process();
        expect(rms(dsp.outputs.outL)).toBe(0);
        expect(dsp.leds.peak).toBe(0);
    });
});

it('preserves the polarity and center level of bass at a partial mix', () => {
    const dsp = sat.createDSP({ sampleRate, bufferSize: 480 });
    dsp.onInputConnected('inR');
    Object.assign(dsp.params, { drive: 0.15, mix: 0.5, bias: 0 });
    for (let b = 0; b < 100; b++) {
        for (let i = 0; i < 480; i++) {
            dsp.inputs.inL[i] = Math.sin(2 * Math.PI * 60 * (i + b*480) / sampleRate);
            dsp.inputs.inR[i] = -dsp.inputs.inL[i];
        }
        dsp.process();
    }
    const wet = dsp.outputs;
    expect(wet.outL.every((v, i) => Math.abs(v + wet.outR[i]) < 0.00001)).toBe(true);
    expect(rms(wet.outL)).toBeGreaterThan(0.55);
});

it('keeps spurious products below −60 dBc against an ideal low-passed 16× Tube reference', () => {
    const hz = 10000, length = 960, factor = 16, highRate = sampleRate * factor;
    const count = length * factor, slope = 0.35 + 4.65 * 0.72;
    let referenceFundamental = 0;
    for (let i = 0; i < count; i++) {
        const phase = 2 * Math.PI * hz * i / highRate;
        referenceFundamental += 2 * Math.tanh(slope * Math.sin(phase)) * Math.sin(phase) / count;
    }
    // For a symmetric transfer at 10 kHz only its fundamental survives ideal
    // reconstruction below 24 kHz. Fit its gain and phase to the filtered path.
    const wet = render({ drive: 1, mode: 0 }, hz, 2);
    let sine = 0, cosine = 0;
    for (let i = 0; i < length; i++) {
        const phase = 2 * Math.PI * hz * i / sampleRate;
        sine += 2 * wet[i] * Math.sin(phase) / length;
        cosine += 2 * wet[i] * Math.cos(phase) / length;
    }
    const gain = Math.hypot(sine, cosine) / referenceFundamental;
    const delay = Math.atan2(cosine, sine);
    let error = 0, power = 0;
    for (let i = 0; i < length; i++) {
        const reference = gain * referenceFundamental * Math.sin(2 * Math.PI * hz * i / sampleRate + delay);
        error += (wet[i] - reference) ** 2;
        power += reference ** 2;
    }
    expect(10 * Math.log10(error / power)).toBeLessThan(-60);
});

it.each([0,1,2])('centers full-trim bass at either bias polarity even while hitting the output rails in mode %i', mode => {
    for (const bias of [-1,1]) {
        const dsp = sat.createDSP({sampleRate:48000, bufferSize:480});
        Object.assign(dsp.params, { mode, drive:1, bias, tone:-1, output:6, mix:1 });
        let sum = 0;
        for (let b = 0; b < 200; b++) {
            for (let i = 0; i < 480; i++) dsp.inputs.inL[i] = 5*Math.sin(2*Math.PI*50*(b*480+i)/48000);
            dsp.process();
            if (b >= 150) sum += dsp.outputs.outL.reduce((s,v) => s+v, 0);
        }
        expect(Math.abs(sum / 24000)).toBeLessThan(0.002);
    }
});
