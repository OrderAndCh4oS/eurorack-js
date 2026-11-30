import { describe, expect, it } from 'vitest';
import filter from '../../src/js/modules/dj-filter/index.js';

const sampleRate = 48000;
const bufferSize = 128;

function toneGain(frequency, params, cv = {}) {
    const dsp = filter.createDSP({ sampleRate, bufferSize });
    Object.assign(dsp.params, params);
    for (const [port, voltage] of Object.entries(cv)) {
        dsp.onInputConnected(port);
        dsp.inputs[port].fill(voltage);
    }
    let sumL = 0, sumR = 0;
    for (let block = 0; block < 160; block++) {
        for (let i = 0; i < bufferSize; i++) {
            dsp.inputs.inL[i] = Math.sin(2 * Math.PI * frequency * (block * bufferSize + i) / sampleRate);
        }
        dsp.process();
        if (block >= 80) {
            for (const v of dsp.outputs.outL) sumL += v * v;
            for (const v of dsp.outputs.outR) sumR += v * v;
        }
    }
    return [sumL, sumR].map(sum => Math.sqrt(2 * sum / (80 * bufferSize)));
}

describe('Stereo DJ Filter', () => {
    it('restores a saved bypass before the first sample of a new instance', () => {
        const dsp = filter.createDSP({ sampleRate, bufferSize: 16 });
        Object.assign(dsp.params, { bypass: 1, sweep: -1 });
        dsp.inputs.inL.set(Array.from({ length: 16 }, (_, i) => i % 2 ? -4.5 : 4.5));
        dsp.process();
        expect(dsp.outputs.outL).toEqual(dsp.inputs.inL);
    });

    it('passes independent dry voltages at noon and normals R to L only with the jack empty', () => {
        const dsp = filter.createDSP({ bufferSize: 4 });
        dsp.inputs.inL.set([-4.5, 0, 1.3, 4.5]);
        dsp.process();
        expect(dsp.outputs.outL).toEqual(dsp.inputs.inL);
        expect(dsp.outputs.outR).toEqual(dsp.inputs.inL);
        dsp.onInputConnected('inR');
        dsp.process();
        expect([...dsp.outputs.outR]).toEqual([0, 0, 0, 0]);
        dsp.inputs.inR.set([3, 0, -3, 0]);
        dsp.process();
        expect(dsp.outputs.outR).toEqual(dsp.inputs.inR);
        dsp.onInputDisconnected('inR');
        dsp.process();
        expect(dsp.outputs.outR).toEqual(dsp.inputs.inL);
    });

    it('sweeps low-pass to the left and high-pass to the right and keeps the limited stops audible', () => {
        expect(toneGain(80, { sweep: -1 })[0]).toBeGreaterThan(0.9);
        expect(toneGain(4000, { sweep: -1 })[0]).toBeLessThan(0.02);
        expect(toneGain(80, { sweep: 1 })[0]).toBeLessThan(0.02);
        expect(toneGain(8000, { sweep: 1 })[0]).toBeGreaterThan(0.9);
        expect(toneGain(100, { sweep: -1, limit: 0 })[0]).toBeLessThan(0.1);
        expect(toneGain(4000, { sweep: 1, limit: 0 })[0]).toBeLessThan(0.1);
    });

    it('adds master and resonance CV to the knob and keeps a silent channel silent', () => {
        expect(toneGain(180, { sweep: 0 }, { masterCV: 5 })[0]).toBeCloseTo(toneGain(180, { sweep: 1 })[0], 5);
        const boosted = toneGain(220, { sweep: -1 }, { resCV: 5 })[0];
        expect(boosted).toBeGreaterThan(toneGain(220, { sweep: -1 })[0] * 2);
        expect(boosted).toBeCloseTo(toneGain(220, { sweep: -1, resonance: 1 })[0], 4);
        const dsp = filter.createDSP({ bufferSize });
        Object.assign(dsp.params, { sweep: -1, resonance: 1 });
        dsp.onInputConnected('inR');
        dsp.inputs.inL.fill(4);
        for (let n = 0; n < 120; n++) dsp.process();
        expect(dsp.outputs.outR.every(v => v === 0)).toBe(true);
    });

    it('routes stereo tilt to the selected filter and accepts bipolar tilt CV', () => {
        const low = { sweep: -0.85, tilt: 1 };
        const both = toneGain(1000, { ...low, tiltRoute: 1 });
        expect(both[0]).toBeGreaterThan(both[1] * 2);
        expect(toneGain(1000, { ...low, tiltRoute: 0 })).toEqual(both);
        const unshifted = toneGain(1000, { ...low, tiltRoute: 2 });
        expect(unshifted[0]).toBe(unshifted[1]);
        const reversed = toneGain(1000, { sweep: -0.85 }, { tiltCV: -5 });
        expect(reversed[1]).toBeCloseTo(both[0], 4);
        expect(reversed[0]).toBeCloseTo(both[1], 4);
        const high = toneGain(400, { sweep: 0.8, tilt: 1, tiltRoute: 2 });
        expect(high[1]).toBeGreaterThan(high[0] * 2);
    });

    it('can engage both attenuverters and lets a silent cable override the +5 V offset', () => {
        const band = { lpAmount: -1, hpAmount: 1, offset: 1 };
        expect(toneGain(50, band)[0]).toBeLessThan(0.02);
        expect(toneGain(5000, band)[0]).toBeLessThan(0.02);
        expect(toneGain(50, band, { hpCV: 0 })[0]).toBeGreaterThan(0.9);
        expect(toneGain(5000, band, { lpCV: 0 })[0]).toBeGreaterThan(0.9);
        expect(toneGain(5000, { lpAmount: -1 }, { lpCV: 5 })[0]).toBeLessThan(0.02);
        expect(toneGain(50, { hpAmount: -1 }, { hpCV: -5 })[0]).toBeLessThan(0.02);
    });

    it('crossfades bypass to exact dry, recovers from invalid inputs and clears state in place', () => {
        const dsp = filter.createDSP({ bufferSize: 256, sampleRate });
        const ports = { ...dsp.inputs, ...dsp.outputs };
        dsp.inputs.inL.fill(4.5);
        dsp.params.sweep = 1;
        for (let n = 0; n < 20; n++) dsp.process();
        dsp.params.bypass = 1;
        dsp.process();
        expect(dsp.outputs.outL[0]).toBeLessThan(0.5);
        expect(dsp.outputs.outL[255]).toBe(dsp.inputs.inL[255]);
        expect(dsp.leds.active).toBe(0);
        dsp.params.bypass = 0;
        dsp.inputs.inL.fill(NaN);
        dsp.inputs.tiltCV.fill(Infinity);
        dsp.outputs.outL.fill(NaN);
        dsp.process();
        expect(dsp.outputs.outL.every(v => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
        dsp.reset();
        expect(dsp.leds.active).toBe(1);
        for (const [id, buffer] of Object.entries({ ...dsp.inputs, ...dsp.outputs })) {
            expect(buffer).toBe(ports[id]);
            expect(buffer.every(v => v === 0)).toBe(true);
        }
    });
});

describe('Stereo DJ Filter on a mixer bus', () => {
    it.each([0, 1])('delivers smooth, symmetric, distinguishable peaks in neutral and bypass (%i)', bypass => {
        const input = [0, 2, 4.5, 4.501, 4.75, 5, 5.25, 6, 8, 10];
        const dsp = filter.createDSP({ sampleRate, bufferSize: input.length });
        Object.assign(dsp.params, { bypass, sweep: bypass ? -1 : 0 });
        dsp.onInputConnected('inR');
        dsp.inputs.inL.set(input);
        dsp.inputs.inR.set(input.map(value => -value));
        dsp.process();
        const left = dsp.outputs.outL;
        expect(left.slice(0, 3)).toEqual(dsp.inputs.inL.slice(0, 3));
        expect((left[3] - 4.5) / 0.001).toBeCloseTo(1, 3);
        expect(left[5]).toBeCloseTo(4.85355, 4);
        expect(left[9]).toBeLessThan(5);
        for (let i = 1; i < input.length; i++) {
            expect(left[i]).toBeGreaterThan(left[i - 1]);
            expect(dsp.outputs.outR[i]).toBe(-left[i]);
        }
    });

    it('passes a legal hot signal into the filter before peak protection', () => {
        const dsp = filter.createDSP({ sampleRate, bufferSize });
        dsp.onInputConnected('inR');
        dsp.inputs.masterCV.fill(-5);
        let peak = 0, error = 0;
        for (let block = 0; block < 24; block++) {
            for (let i = 0; i < bufferSize; i++) {
                const x = Math.sin(2 * Math.PI * 1500 * (block * bufferSize + i) / sampleRate);
                dsp.inputs.inL[i] = x * 9;
                dsp.inputs.inR[i] = x * 3;
            }
            dsp.process();
            if (block >= 12) {
                for (let i = 0; i < bufferSize; i++) {
                    peak = Math.max(peak, Math.abs(dsp.outputs.outL[i]));
                    error = Math.max(error, Math.abs(dsp.outputs.outL[i] - 3 * dsp.outputs.outR[i]));
                }
            }
        }
        expect(peak).toBeGreaterThan(0.05);
        expect(peak).toBeLessThan(1);
        expect(error).toBeLessThan(1e-6);
    });

    it('holds Over for either input in bypass, expires, and clears on reset', () => {
        const dsp = filter.createDSP({ sampleRate, bufferSize });
        dsp.params.bypass = 1;
        dsp.onInputConnected('inR');
        dsp.inputs.inL.fill(-5);
        dsp.inputs.inR.fill(5);
        dsp.process();
        expect(dsp.leds.over).toBe(0);
        dsp.inputs.inR[3] = -5.01;
        dsp.process();
        expect(dsp.leds).toMatchObject({ active: 0, over: 1 });
        dsp.inputs.inR.fill(0);
        for (let block = 0; block < 45; block++) dsp.process();
        expect(dsp.leds.over).toBe(1);
        for (let block = 0; block < 16; block++) dsp.process();
        expect(dsp.leds.over).toBe(0);
        dsp.params.bypass = 0;
        dsp.inputs.inL[bufferSize - 1] = 9;
        dsp.process();
        expect(dsp.leds).toMatchObject({ active: 1, over: 1 });
        dsp.reset();
        expect(dsp.leds.over).toBe(0);
    });

    it('stays finite through a hot bypass crossfade, simultaneous CV and hostile inputs', () => {
        const dsp = filter.createDSP({ sampleRate, bufferSize });
        const { inputs, outputs } = dsp;
        dsp.onInputConnected('inR');
        inputs.inL.fill(0);
        inputs.inR.fill(10);
        Object.assign(dsp.params, { resonance: 1, lpAmount: 1, hpAmount: 1 });
        dsp.onInputConnected('lpCV');
        dsp.onInputConnected('hpCV');
        for (let block = 0; block < 40; block++) {
            dsp.params.bypass = Number(block % 4 === 0);
            for (let i = 0; i < bufferSize; i++) {
                inputs.inR[i] = [9.5, -9.5, 2e35, NaN, Infinity, -Infinity][i % 6];
                inputs.masterCV[i] = 5 * Math.sin(i * 0.03);
                inputs.lpCV[i] = -4 * Math.sin(i * 0.1);
                inputs.hpCV[i] = 4 * Math.cos(i * 0.15);
            }
            dsp.process();
            expect(outputs.outL.every(value => value === 0)).toBe(true);
            expect(outputs.outR.every(value => Number.isFinite(value) && Math.abs(value) <= 5)).toBe(true);
        }
        const ports = filter.ui.inputs.filter(input => input.signal === 'audio');
        expect(ports.map(input => input.voltage)).toEqual(ports.map(() => ({ min: -10, max: 10, normal: 0 })));
    });
});
