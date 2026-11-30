import { describe, expect, it, vi } from 'vitest';
import warm from '../../src/js/modules/warm/index.js';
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

describe('WARM stereo warming processor', () => {
    it('aligns dry delay, wet/dry interpolation and maintains stereo normals', () => {
        const dsp = warm.createDSP({ sampleRate: rate, bufferSize: 128 });
        dsp.params.mix = 0;
        dsp.inputs.inL[0] = 2;
        dsp.process();
        const delay = dsp.outputs.outL.indexOf(2);
        expect(delay).toBe(36);
        expect(dsp.outputs.outR).toEqual(dsp.outputs.outL);
        dsp.onInputConnected('inR');
        dsp.reset();
        dsp.inputs.inL[0] = 2;
        dsp.process();
        expect(rms(dsp.outputs.outR)).toBe(0);
        dsp.onInputDisconnected('inR');
        dsp.reset();
        dsp.inputs.inL[0] = 2;
        dsp.process();
        expect(dsp.outputs.outR[delay]).toBe(2);
        dsp.reset();
        Object.assign(dsp.params, { mix: 1, drive: 0 });
        dsp.inputs.inL[0] = 0.01;
        dsp.process();
        expect(dsp.outputs.outL.indexOf(Math.max(...dsp.outputs.outL))).toBe(delay);
        for (const hz of [50, 1000, 8000]) {
            const dry = render(warm, { mix: 0 }, hz),
                wet = render(warm, { mix: 1 }, hz);
            const half = render(warm, { mix: 0.5 }, hz);
            expect(Math.max(...half.map((v, i) => Math.abs(v - (dry[i] + wet[i]) / 2)))).toBeLessThan(
                0.00002
            );
            expect(rms(half)).toBeGreaterThan(rms(dry) * 0.8);
        }
    });
    it('calibrates four recognizably different harmonic signatures at 2 V peak', () => {
        const colors = [0, 1, 2, 3].map((distType) => render(warm, { drive: 1, distType }));
        for (const output of colors) expect(Math.abs(db(rms(output) / Math.SQRT2))).toBeLessThan(1.2);
        expect(project(colors[1], 2000)).toBeGreaterThan(project(colors[0], 2000) + 0.08);
        expect(project(colors[2], 3000)).toBeGreaterThan(project(colors[0], 3000) + 0.12);
        expect(project(colors[3], 5000)).toBeGreaterThan(project(colors[2], 5000) + 0.035);
    });
    it.each([0, 1, 2, 3])(
        'holds unintended high-frequency products below −60 dBc in color %i',
        (distType) => {
            for (const volts of [2, 5])
                expect(foldedSpur(render(warm, { drive: 1, distType }, 10000, volts))).toBeLessThan(-60);
        }
    );
    it('links RMS reduction to either channel, and supports a patched silent or loud external key', () => {
        const params = { comp: 1, drive: 0 };
        const quiet = render(warm, params, 1000, 0.15);
        const hot = render(warm, params, 1000, 0.15, (d) => {
            d.onInputConnected('inR');
            d.inputs.inR.fill(4);
        });
        expect(rms(hot)).toBeLessThan(rms(quiet) * 0.55);
        const silentKey = render(warm, params, 1000, 0.15, (d) => {
            d.onInputConnected('inR');
            d.inputs.inR.fill(4);
            d.onInputConnected('sidechain');
        });
        expect(rms(silentKey)).toBeCloseTo(rms(quiet), 3);
        const external = render(warm, params, 1000, 0.15, (d) => {
            d.onInputConnected('sidechain');
            d.inputs.sidechain.fill(4);
        });
        expect(rms(external)).toBeLessThan(rms(quiet) * 0.55);
    });
    it('high-passes the wet path, closes high cut, gates quiet returns and supports the CV endpoints', () => {
        const bass = [0, 1, 2, 3, 4].map((loCut) => rms(render(warm, { loCut, drive: 0 }, 50, 0.1)));
        expect(bass).toEqual([...bass].sort((a, b) => b - a));
        expect(bass[4]).toBeLessThan(bass[0] * 0.2);
        expect(rms(render(warm, { gate: 1 }, 1000, 0.01))).toBeLessThan(0.0002);
        expect(rms(render(warm, { gate: 0 }, 1000, 0.01))).toBeGreaterThan(0.003);
        const bright = render(warm, { drive: 0 }, 4000);
        const dark = render(warm, { drive: 0 }, 4000, 2, (d) => d.inputs.hiCutCV.fill(-5));
        expect(rms(dark)).toBeLessThan(0.01 * rms(bright));
        const driven = render(warm, { drive: 0, distType: 1 }, 1000, 2, (d) => d.inputs.driveCV.fill(5));
        expect(project(driven, 2000)).toBeGreaterThan(0.1);
        expect(render(warm, { mix: 1 }, 1000, 2, (d) => d.inputs.mixCV.fill(-5))).toEqual(
            render(warm, { mix: 0 })
        );
        expect(rms(render(warm, { outLvl: 0 }))).toBe(0);
    });
    it('recovers from nonfinite inputs and resets dynamics, filters and FIR history', () => {
        const dsp = warm.createDSP({ sampleRate: rate, bufferSize: 128 });
        dsp.inputs.inL.fill(3);
        dsp.inputs.inL[4] = NaN;
        dsp.params.comp = 1;
        for (let b = 0; b < 20; b++) dsp.process();
        expect(dsp.outputs.outL.every(Number.isFinite)).toBe(true);
        expect(dsp.leds.gr).toBeGreaterThan(0);
        dsp.reset();
        dsp.process();
        expect(rms(dsp.outputs.outL)).toBe(0);
        expect(dsp.leds.gr).toBe(0);
    });
    it('bounds a minute of mixed feedback, sweeps and full-level asymmetric bass', () => {
        const { max, mean, meanRight, railFraction } = stress(warm, {
            distType: 1,
            drive: 0.15,
            mix: 1,
            outLvl: 1
        });
        expect(max).toBe(5);
        expect(Math.abs(mean)).toBeLessThan(0.002);
        expect(Math.abs(meanRight)).toBeLessThan(0.002);
        expect(railFraction).toBeGreaterThan(0.1);
    }, 30000);
});

it('slews live color, cutoff and level changes without a sample discontinuity', () => {
    const a = warm.createDSP({ sampleRate: rate, bufferSize: 128 }),
        b = warm.createDSP({ sampleRate: rate, bufferSize: 128 });
    for (let block = 0; block < 75; block++) {
        for (let i = 0; i < 128; i++)
            a.inputs.inL[i] = b.inputs.inL[i] = 3 * Math.cos((2 * Math.PI * 250 * (block * 128 + i)) / rate);
        if (block === 60)
            Object.assign(a.params, { distType: 3, drive: 1, loCut: 4, hiCut: 0.48, outLvl: 0.55 });
        a.process();
        b.process();
        if (block === 60) expect(Math.abs(a.outputs.outL[0] - b.outputs.outL[0])).toBeLessThan(0.015);
    }
    expect(rms(a.outputs.outL)).toBeLessThan(0.8 * rms(b.outputs.outL));
});

it.each([-5, 5])('rejects sustained wet-path DC at %i V even with asymmetric drive', (volts) => {
    const dsp = warm.createDSP({ sampleRate: rate, bufferSize: 480 });
    Object.assign(dsp.params, { distType: 1, drive: 0.15, outLvl: 1 });
    dsp.inputs.inL.fill(volts);
    for (let b = 0; b < 100; b++) dsp.process();
    expect(Math.max(...dsp.outputs.outL.map(Math.abs))).toBeLessThan(0.002);
});

it.each([0, 1, 2, 3])(
    'preserves wanted two-tone sidebands of color %i against 8× and 16× references',
    (distType) => {
        const p = { distType, drive: 1 };
        const direct = intermodulation(warm, p, 1),
            ref8 = intermodulation(warm, p, 8),
            ref16 = intermodulation(warm, p, 16);
        for (let i = 0; i < 2; i++) {
            expect(Math.abs(ref8[i] - ref16[i])).toBeLessThan(0.08);
            expect(Math.abs(direct[i] - ref16[i])).toBeLessThan(0.6);
        }
    }
);

it.each([-5, 5])(
    'releases saturated partial-dry input at %i V without storing a false DC signal',
    (volts) => {
        for (const nextMix of [0, 0.1, 1]) {
            const dsp = warm.createDSP({ sampleRate: 48000, bufferSize: 480 });
            Object.assign(dsp.params, { mix: 0.1, outLvl: 1 });
            dsp.onInputConnected('inR');
            dsp.inputs.inL.fill(volts);
            for (let block = 0; block < 200; block++) dsp.process();
            expect(dsp.outputs.outL[479]).toBe(Math.sign(volts) * 5);
            expect(dsp.outputs.outR.every((x) => x === 0)).toBe(true);
            dsp.inputs.inL.fill(0);
            dsp.params.mix = nextMix;
            for (let block = 0; block < 15; block++) dsp.process();
            expect(Math.max(...dsp.outputs.outL.map(Math.abs))).toBeLessThan(0.002);
            expect(dsp.outputs.outR.every((x) => x === 0)).toBe(true);
        }
    }
);

it('clears inaudible wet filter tails before they enter the Float32 subnormal range', () => {
    const dsp = warm.createDSP({ sampleRate: 48000, bufferSize: 128 });
    dsp.inputs.inL[0] = 1;
    let subnormals = 0;
    for (let block = 0; block < 800; block++) {
        dsp.process();
        for (const value of dsp.outputs.outL)
            if (value !== 0 && Math.abs(value) < 2 ** -126) subnormals++;
        dsp.inputs.inL.fill(0);
    }
    expect(subnormals).toBe(0);
    expect(dsp.outputs.outL.every((value) => value === 0)).toBe(true);
    dsp.inputs.inL[0] = 1;
    dsp.process();
    expect(Math.max(...dsp.outputs.outL)).toBeGreaterThan(0.1);
});

it('keeps both channel waveforms continuous across block boundaries as the external key crosses the knee', () => {
    function run(frames) {
        const dsp = warm.createDSP({ sampleRate: 48000, bufferSize: frames });
        Object.assign(dsp.params, { distType: 1, drive: .44, comp: .48, hiCut: .66, mix: .74, outLvl: .96 });
        dsp.onInputConnected('inR');
        dsp.onInputConnected('sidechain');
        const result = new Float32Array(8192 * 2);
        for (let offset = 0; offset < 8192; offset += frames) {
            for (let i = 0; i < frames; i++) {
                const sample = offset + i;
                dsp.inputs.inL[i] = 3 * Math.sin(sample * .097);
                dsp.inputs.inR[i] = 2.5 * Math.cos(sample * .21);
                dsp.inputs.sidechain[i] = (1 + Math.sin(sample * .001)) * 2 * Math.sin(sample * .074);
                dsp.inputs.driveCV[i] = Math.sin(sample * .007);
            }
            dsp.process();
            result.set(dsp.outputs.outL, offset);
            result.set(dsp.outputs.outR, 8192 + offset);
        }
        return result;
    }
    expect(run(128)).toEqual(run(512));
});

async function createReferencePair() {
    const { createNativeDspKernel } = await import('../../src/js/utils/native-dsp-kernel.js');
    expect(createNativeDspKernel()).not.toBeNull();
    const native = warm.createDSP({ sampleRate: 48000, bufferSize: 128 });
    let fallback;
    try {
        vi.resetModules();
        vi.stubGlobal('WebAssembly', undefined);
        const withoutWasm = (await import('../../src/js/modules/warm/index.js')).default;
        fallback = withoutWasm.createDSP({ sampleRate: 48000, bufferSize: 128 });
    } finally {
        vi.unstubAllGlobals();
        vi.resetModules();
    }

    return [native, fallback];
}

it('matches the reference Tube bias cancellation down to float32 tail samples', async () => {
    const [native, fallback] = await createReferencePair();
    for (const dsp of [native, fallback]) {
        dsp.params.distType = 1;
        dsp.params.drive = 0.44;
        dsp.onInputConnected('inR');
        for (let i = 0; i < 128; i++) {
            const amplitude = 10 ** (-16 + 10 * i / 128);
            dsp.inputs.inL[i] = amplitude * Math.sin(0.35 * i);
            dsp.inputs.inR[i] = amplitude * Math.cos(0.52 * i);
        }
        dsp.process();
    }
    for (const port of ['outL', 'outR']) {
        expect(Array.from(native.outputs[port])).toEqual(Array.from(fallback.outputs[port]));
    }
});

it('matches the JavaScript fallback through interrupted color fades, key changes and reset', async () => {
    const voices = await createReferencePair();
    const [native, fallback] = voices;
    let largestDifference = 0;
    for (let b = 0; b < 180; b++) {
        for (const dsp of voices) {
            if (b === 0) dsp.onInputConnected('inR');
            if (b === 36) dsp.onInputConnected('sidechain');
            if (b === 88) dsp.onInputDisconnected('inR');
            if (b === 120) dsp.reset();
            // Several changes land within the eight-millisecond color crossfade.
            dsp.params.distType = b < 40 ? Math.floor(b / 8) % 4 : Math.floor(b / 2) % 4;
            dsp.params.comp = .75;
            dsp.params.hiCut = .65;
            for (let i = 0; i < 128; i++) {
                const sample = 128 * b + i;
                dsp.inputs.inL[i] = 4 * Math.sin(sample * .035);
                dsp.inputs.inR[i] = 4 * Math.cos(sample * .29);
                dsp.inputs.sidechain[i] = 5 * Math.sin(sample * .14);
                dsp.inputs.driveCV[i] = 5 * Math.sin(sample * .071);
                dsp.inputs.mixCV[i] = -2 + 2 * Math.cos(sample * .11);
            }
            dsp.process();
        }
        for (const output of ['outL', 'outR']) {
            for (let i = 0; i < 128; i++) {
                largestDifference = Math.max(largestDifference,
                    Math.abs(native.outputs[output][i] - fallback.outputs[output][i]));
            }
        }
    }
    expect(largestDifference).toBe(0);
});
