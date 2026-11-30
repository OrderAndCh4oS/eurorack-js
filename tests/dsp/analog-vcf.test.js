import { describe, it, expect } from 'vitest';
import filter from '../../src/js/modules/analog-vcf/index.js';

const rate = 48000;
const block = 128;
function tone(params, hz, cv = {}, level = .2) {
    const dsp = filter.createDSP({ sampleRate: rate, bufferSize: block });
    Object.assign(dsp.params, params);
    for (const [key, value] of Object.entries(cv)) dsp.inputs[key].fill(value);
    let energy = 0;
    for (let b = 0; b < 80; b++) {
        for (let i = 0; i < block; i++) dsp.inputs.inL[i] = level * Math.sin(2 * Math.PI * hz * (b * block + i) / rate);
        dsp.process();
        if (b >= 40) for (const v of dsp.outputs.outL) energy += v * v;
    }
    return Math.sqrt(energy / (40 * block));
}
describe('stereo analog filter', () => {
    it.each([0, 1, 2])('tracks bipolar cutoff at one volt per octave in mode %i', mode => {
        const params = { mode, cutoff: .5, resonance: .1, drive: .1, cvAmt: 1 };
        const open = tone(params, 1200, {cutoffCV: 1});
        expect(open).toBeGreaterThan(tone(params, 1200) * 1.6);
        expect(open).toBeCloseTo(tone({...params, cvAmt: -1}, 1200, {cutoffCV: -1}), 7);
        expect(open).toBeCloseTo(tone({...params, cutoff: .5 + Math.log(2) / Math.log(1000)}, 1200), 7);
        expect(tone({...params, cvAmt: 0}, 1200, {cutoffCV: -5})).toBeCloseTo(tone(params, 1200), 7);
        expect(tone({...params, drive: .6}, 800)).toBeCloseTo(tone(params, 800, {driveCV: 2.5}), 7);
        expect(tone({...params, resonance: .6}, 800)).toBeCloseTo(tone(params, 800, {resCV: 2.5}), 7);
    });
    it('morphs SEM through a notch to HP and the BP endpoint', () => {
        const base = {mode: 2, cutoff: Math.log(1000 / 20) / Math.log(1000), resonance: .4, drive: 0};
        const response = (position, hz) => tone({...base, response: position}, hz);
        expect(response(0, 100)).toBeGreaterThan(response(0, 10000) * 15);
        expect(response(.75, 10000)).toBeGreaterThan(response(.75, 100) * 15);
        expect(response(.375, 1000)).toBeLessThan(response(1, 1000) / 10);
        expect(response(1, 1000)).toBeGreaterThan(response(1, 100) * 3);
    });
    it.each([0,1,2])('normals R to L, isolates a cabled right and recovers from overdrive in mode %i', mode => {
        const dsp = filter.createDSP({ sampleRate: rate, bufferSize: block });
        Object.assign(dsp.params, {mode, drive: 1, resonance: 1});
        dsp.inputs.inL[3] = 5;
        dsp.process();
        expect(dsp.outputs.outL).toEqual(dsp.outputs.outR);
        expect(dsp.leds.active).toBeGreaterThan(0);
        dsp.reset();
        dsp.onInputConnected('inR');
        dsp.inputs.inL.fill(5);
        for (let i = 0; i < 250; i++) dsp.process();
        expect(dsp.outputs.outR.every(v => v === 0)).toBe(true);
        expect(dsp.outputs.outL.every(v => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
        expect(Math.abs(dsp.outputs.outL.reduce((a,b) => a+b,0)/block)).toBeLessThan(.002);
        dsp.onInputDisconnected('inR');
        dsp.reset();
        dsp.inputs.inL[0] = 1;
        dsp.process();
        expect(dsp.outputs.outL).toEqual(dsp.outputs.outR);
    });
});

it('rejects the 13 kHz folding product of a driven 7 kHz sine before decimation in Ladder', () => {
    const dsp = filter.createDSP({sampleRate: rate, bufferSize: block});
    Object.assign(dsp.params, {mode: 1, cutoff: Math.log(800) / Math.log(1000), resonance: .35, drive: 1});
    const real = [0, 0], imag = [0, 0];
    for (let b = 0; b < 90; b++) {
        for (let i = 0; i < block; i++) dsp.inputs.inL[i] = 4 * Math.sin(2 * Math.PI * 7000 * (b * block + i) / rate);
        dsp.process();
        if (b >= 15) for (let i = 0; i < block; i++) {
            for (const [k, hz] of [7000, 13000].entries()) {
                const phase = 2 * Math.PI * hz * (b * block + i) / rate;
                real[k] += dsp.outputs.outL[i] * Math.cos(phase);
                imag[k] -= dsp.outputs.outL[i] * Math.sin(phase);
            }
        }
    }
    expect(20 * Math.log10(Math.hypot(real[1], imag[1]) / Math.hypot(real[0], imag[0]))).toBeLessThan(-60);
});

it.each([0, 1, 2])('keeps nonharmonic products below −60 dBc for high driven tones in mode %i', mode => {
    for (const sampleRate of [44100, 48000, 96000]) {
        const n = sampleRate / 10;
        // Each tone and every harmonic or fold is coherent on this grid.
        const grid = sampleRate === 44100 ? 100 : 1000;
        const period = sampleRate / grid;
        for (const hz of [7000, 10000]) {
            const d = filter.createDSP({sampleRate, bufferSize: n});
            Object.assign(d.params, {mode, cutoff: .975, resonance: .35, drive: 1, response: .75});
            for (let i = 0; i < n; i++) d.inputs.inL[i] = 3 * Math.sin(2 * Math.PI * hz * i / sampleRate);
            for (let b = 0; b < 8; b++) d.process();
            const average = new Float64Array(period);
            for (let i = 0; i < n; i++) average[i % period] += d.outputs.outL[i];
            const bins = Array.from({length: Math.floor(period / 2)}, (_, index) => {
                let real = 0, imag = 0;
                for (let i = 0; i < period; i++) {
                    const phase = 2 * Math.PI * (index + 1) * i / period;
                    real += average[i] * Math.cos(phase);
                    imag += average[i] * Math.sin(phase);
                }
                return Math.hypot(real, imag);
            });
            const spurs = bins.filter((_, i) => (grid * (i + 1)) % hz !== 0);
            expect(20 * Math.log10(Math.max(...spurs) / bins[hz / grid - 1])).toBeLessThan(-60);
        }
    }
});

it.each([0,1,2])('preserves both running filter histories as a cable breaks and restores the stereo normal in mode %i', mode => {
    const mono = filter.createDSP({sampleRate:rate, bufferSize:block});
    const stereo = filter.createDSP({sampleRate:rate, bufferSize:block});
    mono.params.mode = stereo.params.mode = mode;
    stereo.onInputConnected('inR');
    for (let b = 0; b < 23; b++) {
        if (b === 9) mono.onInputConnected('inR');
        if (b === 15) mono.onInputDisconnected('inR');
        for (let i = 0; i < block; i++) {
            const sample = Math.sin((b * block + i) * .077) * 3;
            mono.inputs.inL[i] = stereo.inputs.inL[i] = sample;
            mono.inputs.inR[i] = stereo.inputs.inR[i] = b < 9 || b >= 15 ? sample : 0;
        }
        mono.process();
        stereo.process();
        expect(mono.outputs.outR).toEqual(stereo.outputs.outR);
    }
});

it('applies identical sample-rate coefficients to both stereo channels during mode and CV changes', () => {
    const make = () => filter.createDSP({ sampleRate: 48000, bufferSize: 128 });
    const stereo = make();
    const left = make();
    const right = make();
    stereo.onInputConnected('inR');
    for (let b = 0; b < 36; b++) {
        const controls = { mode: Math.floor(b / 12), resonance: b / 35, drive: 1 - b / 45, response: b / 35 };
        for (const dsp of [stereo, left, right]) Object.assign(dsp.params, controls);
        for (let i = 0; i < 128; i++) {
            const sample = 128 * b + i;
            stereo.inputs.inL[i] = left.inputs.inL[i] = 4 * Math.sin(0.17 * sample);
            stereo.inputs.inR[i] = right.inputs.inL[i] = 2 * Math.cos(0.41 * sample);
            for (const dsp of [stereo, left, right]) {
                dsp.inputs.cutoffCV[i] = 4 * Math.sin(0.059 * sample);
                dsp.inputs.resCV[i] = 3 * Math.cos(0.023 * sample);
                dsp.inputs.driveCV[i] = 2 * Math.sin(0.014 * sample);
            }
        }
        for (const dsp of [stereo, left, right]) dsp.process();
        expect(stereo.outputs.outL).toEqual(left.outputs.outL);
        expect(stereo.outputs.outR).toEqual(right.outputs.outL);
    }
});
