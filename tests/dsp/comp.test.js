import { describe, it, expect, beforeEach } from 'vitest';
import compModule from '../../src/js/modules/comp/index.js';

const sampleRate = 44100;
const bufferSize = 256;

function createComp() {
    return compModule.createDSP({ sampleRate, bufferSize });
}

function runBlocks(dsp, count = 1) {
    for (let i = 0; i < count; i++) dsp.process();
}

function setProgram(dsp, left, right = left) {
    dsp.inputs.inL.fill(left);
    dsp.inputs.inR.fill(right);
    dsp.onInputConnected('inR');
}

function configureFastCompressor(dsp) {
    dsp.params.threshold = 0.35;
    dsp.params.ratio = 1;
    dsp.params.attack = 0;
    dsp.params.release = 0;
    dsp.params.makeup = 12 / 30;
    dsp.params.mix = 1;
    dsp.params.detector = 1;
    dsp.params.mode = 0;
    dsp.params.filterMode = 0;
    dsp.params.bypass = 0;
}

function maxAbs(buffer) {
    return Math.max(...Array.from(buffer, Math.abs));
}

function expectFinite(buffer) {
    expect(Array.from(buffer).every(Number.isFinite)).toBe(true);
}

describe('COMP Module', () => {
    let dsp;

    beforeEach(() => {
        dsp = createComp();
    });

    describe('initialization', () => {
        it('creates the panel contract from the research spec', () => {
            expect(compModule.id).toBe('comp');
            expect(compModule.category).toBe('utility');
            expect(compModule.hp).toBe(8);

            for (const port of ['inL', 'inR', 'sidechain', 'thresholdCV', 'attackCV', 'releaseCV', 'makeupCV', 'filterCV']) {
                expect(dsp.inputs[port]).toBeInstanceOf(Float32Array);
                expect(dsp.inputs[port].length).toBe(bufferSize);
            }

            for (const port of ['outL', 'outR', 'env', 'gr']) {
                expect(dsp.outputs[port]).toBeInstanceOf(Float32Array);
                expect(dsp.outputs[port].length).toBe(bufferSize);
            }

            for (const param of ['threshold', 'ratio', 'attack', 'release', 'makeup', 'sideFilter', 'mix', 'mode', 'detector', 'filterMode', 'bypass']) {
                expect(dsp.params).toHaveProperty(param);
            }

            expect(dsp.leds).toEqual({ level: 0, gainReduction: 0, limit: 0 });
        });

        it('starts near the documented default values', () => {
            expect(dsp.params.threshold).toBeCloseTo(24 / 36, 5);
            expect(dsp.params.ratio).toBeGreaterThan(0.45);
            expect(dsp.params.ratio).toBeLessThan(0.47);
            expect(dsp.params.attack).toBeCloseTo(2 / 3, 2);
            expect(dsp.params.release).toBeGreaterThan(0.53);
            expect(dsp.params.release).toBeLessThan(0.54);
            expect(dsp.params.makeup).toBeCloseTo(0.4, 5);
            expect(dsp.params.mix).toBe(1);
        });
    });

    describe('basic processing', () => {
        it('outputs silence and finite buffers with no input', () => {
            runBlocks(dsp, 4);

            expect(maxAbs(dsp.outputs.outL)).toBe(0);
            expect(maxAbs(dsp.outputs.outR)).toBe(0);
            expect(maxAbs(dsp.outputs.env)).toBe(0);
            expect(maxAbs(dsp.outputs.gr)).toBe(0);

            for (const buffer of Object.values(dsp.outputs)) expectFinite(buffer);
            expect(dsp.leds.level).toBe(0);
            expect(dsp.leds.gainReduction).toBe(0);
        });

        it('passes below-threshold audio without gain reduction at 0 dB makeup', () => {
            dsp.params.threshold = 1;
            dsp.params.ratio = 1;
            dsp.params.makeup = 12 / 30;
            dsp.params.detector = 1;
            setProgram(dsp, 0.5);

            dsp.process();

            expect(dsp.outputs.outL[bufferSize - 1]).toBeCloseTo(0.5, 5);
            expect(dsp.outputs.outR[bufferSize - 1]).toBeCloseTo(0.5, 5);
            expect(maxAbs(dsp.outputs.gr)).toBe(0);
        });

        it('reduces above-threshold audio as ratio increases', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 4);

            dsp.params.ratio = 0;
            runBlocks(dsp, 20);
            const unityRatioOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.params.ratio = 1;
            runBlocks(dsp, 80);
            const highRatioOut = dsp.outputs.outL[bufferSize - 1];

            expect(unityRatioOut).toBeCloseTo(4, 4);
            expect(highRatioOut).toBeLessThan(2.2);
            expect(dsp.outputs.gr[bufferSize - 1]).toBeGreaterThan(1);
            expect(dsp.leds.gainReduction).toBeGreaterThan(0);
        });

        it('blends dry and compressed signals with mix', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.params.mix = 0;
            runBlocks(dsp, 60);
            const dryOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.params.mix = 1;
            runBlocks(dsp, 60);
            const wetOut = dsp.outputs.outL[bufferSize - 1];

            expect(dryOut).toBeCloseTo(4, 4);
            expect(wetOut).toBeLessThan(dryOut);
        });

        it('protects audio outputs at +/-5 V and lights the limit LED when clipped', () => {
            dsp.params.threshold = 1;
            dsp.params.ratio = 0;
            dsp.params.makeup = 1;
            dsp.params.detector = 1;
            setProgram(dsp, 5);

            dsp.process();

            expect(maxAbs(dsp.outputs.outL)).toBeLessThanOrEqual(5);
            expect(maxAbs(dsp.outputs.outR)).toBeLessThanOrEqual(5);
            expect(dsp.leds.limit).toBe(1);
        });
    });

    describe('controls and CV', () => {
        it('threshold CV lowers and raises the compression point by 6 dB per volt', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 2);
            dsp.inputs.thresholdCV.fill(-2);
            runBlocks(dsp, 60);
            const loweredThresholdOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 2);
            dsp.inputs.thresholdCV.fill(2);
            runBlocks(dsp, 60);
            const raisedThresholdOut = dsp.outputs.outL[bufferSize - 1];

            expect(loweredThresholdOut).toBeLessThan(raisedThresholdOut);
        });

        it('attack knob and CV control gain-reduction rise speed', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 5);
            dsp.params.attack = 0;
            dsp.inputs.attackCV.fill(-5);
            dsp.process();
            const fastAttackOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 5);
            dsp.params.attack = 1;
            dsp.inputs.attackCV.fill(5);
            dsp.process();
            const slowAttackOut = dsp.outputs.outL[bufferSize - 1];

            expect(fastAttackOut).toBeLessThan(slowAttackOut);
        });

        it('release knob and CV control gain-reduction recovery speed', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 5);
            dsp.params.release = 0;
            dsp.inputs.releaseCV.fill(-5);
            runBlocks(dsp, 60);
            setProgram(dsp, 0.2);
            dsp.process();
            const fastReleaseGr = dsp.outputs.gr[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 5);
            dsp.params.release = 1;
            dsp.inputs.releaseCV.fill(5);
            runBlocks(dsp, 60);
            setProgram(dsp, 0.2);
            dsp.process();
            const slowReleaseGr = dsp.outputs.gr[bufferSize - 1];

            expect(fastReleaseGr).toBeLessThan(slowReleaseGr);
        });

        it('makeup CV changes level and respects the final ceiling', () => {
            dsp.params.threshold = 1;
            dsp.params.ratio = 0;
            dsp.params.makeup = 12 / 30;
            dsp.params.detector = 1;
            setProgram(dsp, 1);
            dsp.inputs.makeupCV.fill(-1);
            dsp.process();
            const lowerMakeup = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            dsp.params.threshold = 1;
            dsp.params.ratio = 0;
            dsp.params.makeup = 12 / 30;
            dsp.params.detector = 1;
            setProgram(dsp, 1);
            dsp.inputs.makeupCV.fill(1);
            dsp.process();
            const higherMakeup = dsp.outputs.outL[bufferSize - 1];

            expect(higherMakeup).toBeGreaterThan(lowerMakeup);

            setProgram(dsp, 5);
            dsp.inputs.makeupCV.fill(5);
            dsp.process();
            expect(maxAbs(dsp.outputs.outL)).toBeLessThanOrEqual(5);
        });

        it('filter mode and filter CV alter sidechain detector sensitivity', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 3);
            dsp.inputs.sidechain.fill(5);
            dsp.onInputConnected('sidechain');
            dsp.params.filterMode = 0;
            runBlocks(dsp, 80);
            const unfilteredOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 3);
            dsp.inputs.sidechain.fill(5);
            dsp.onInputConnected('sidechain');
            dsp.params.filterMode = 1;
            dsp.params.sideFilter = 1;
            dsp.inputs.filterCV.fill(2);
            runBlocks(dsp, 80);
            const highPassedOut = dsp.outputs.outL[bufferSize - 1];

            expect(highPassedOut).toBeGreaterThan(unfilteredOut);
        });
    });

    describe('detector, sidechain, and stereo behavior', () => {
        it('peak detector reacts more strongly than RMS detector to a transient', () => {
            configureFastCompressor(dsp);
            dsp.inputs.inL[0] = 5;
            dsp.params.detector = 0;
            dsp.process();
            const rmsEnv = maxAbs(dsp.outputs.env);

            dsp.reset();
            configureFastCompressor(dsp);
            dsp.inputs.inL[0] = 5;
            dsp.params.detector = 1;
            dsp.process();
            const peakEnv = maxAbs(dsp.outputs.env);

            expect(peakEnv).toBeGreaterThan(rmsEnv);
            expect(peakEnv).toBeCloseTo(10, 5);
        });

        it('external sidechain ducks program audio independently of program level', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 1);
            runBlocks(dsp, 40);
            const noSidechainOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 1);
            dsp.inputs.sidechain.fill(5);
            dsp.onInputConnected('sidechain');
            runBlocks(dsp, 80);
            const duckedOut = dsp.outputs.outL[bufferSize - 1];

            expect(duckedOut).toBeLessThan(noSidechainOut);
            expect(dsp.outputs.env[bufferSize - 1]).toBeGreaterThan(9);
        });

        it('normalizes unpatched right input from left input', () => {
            configureFastCompressor(dsp);
            dsp.inputs.inL.fill(1.25);

            dsp.process();

            expect(dsp.outputs.outL[bufferSize - 1]).toBeCloseTo(dsp.outputs.outR[bufferSize - 1], 5);
            expect(dsp.outputs.outR[bufferSize - 1]).toBeGreaterThan(0);
        });

        it('preserves a connected silent right channel', () => {
            dsp.params.bypass = 1;
            dsp.inputs.inL.fill(2);
            dsp.inputs.inR.fill(0);
            dsp.onInputConnected('inR');

            dsp.process();

            expect(dsp.outputs.outL[bufferSize - 1]).toBe(2);
            expect(dsp.outputs.outR[bufferSize - 1]).toBe(0);
        });

        it('uses a connected silent sidechain instead of falling back to program audio', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.inputs.sidechain.fill(0);
            dsp.onInputConnected('sidechain');

            runBlocks(dsp, 80);

            expect(dsp.outputs.outL[bufferSize - 1]).toBeCloseTo(4, 4);
            expect(dsp.outputs.gr[bufferSize - 1]).toBe(0);
        });

        it('restores program detection when the sidechain cable is removed', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.onInputConnected('sidechain');
            dsp.onInputDisconnected('sidechain');

            runBlocks(dsp, 80);

            expect(dsp.outputs.outL[bufferSize - 1]).toBeLessThan(2.2);
            expect(dsp.outputs.gr[bufferSize - 1]).toBeGreaterThan(1);
        });

        it('uses stereo-linked gain reduction when either channel crosses threshold', () => {
            configureFastCompressor(dsp);
            dsp.inputs.inL.fill(5);
            dsp.inputs.inR.fill(1);
            dsp.onInputConnected('inR');
            runBlocks(dsp, 80);

            expect(dsp.outputs.outR[bufferSize - 1]).toBeLessThan(1);
            expect(dsp.outputs.outL[bufferSize - 1] / 5).toBeCloseTo(dsp.outputs.outR[bufferSize - 1] / 1, 1);
        });

        it('emits 0-10 V envelope and gain-reduction CV outputs', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 5);
            runBlocks(dsp, 80);

            for (const value of dsp.outputs.env) {
                expect(value).toBeGreaterThanOrEqual(0);
                expect(value).toBeLessThanOrEqual(10);
            }
            for (const value of dsp.outputs.gr) {
                expect(value).toBeGreaterThanOrEqual(0);
                expect(value).toBeLessThanOrEqual(10);
            }
            expect(dsp.outputs.env[bufferSize - 1]).toBeCloseTo(10, 5);
            expect(dsp.outputs.gr[bufferSize - 1]).toBeGreaterThan(0);
        });
    });

    describe('modes and state', () => {
        it('limit mode forces peak high-ratio behavior and lights the limit LED', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.params.ratio = 0;
            dsp.params.mode = 0;
            runBlocks(dsp, 20);
            const compModeOut = dsp.outputs.outL[bufferSize - 1];

            dsp.reset();
            configureFastCompressor(dsp);
            setProgram(dsp, 4);
            dsp.params.ratio = 0;
            dsp.params.mode = 1;
            runBlocks(dsp, 80);
            const limitModeOut = dsp.outputs.outL[bufferSize - 1];

            expect(limitModeOut).toBeLessThan(compModeOut);
            expect(dsp.leds.limit).toBe(1);
        });

        it('bypass passes dry audio and suppresses env/gr outputs', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 3);
            dsp.inputs.sidechain.fill(5);
            dsp.onInputConnected('sidechain');
            dsp.params.bypass = 1;

            dsp.process();

            expect(dsp.outputs.outL[bufferSize - 1]).toBeCloseTo(3, 5);
            expect(dsp.outputs.outR[bufferSize - 1]).toBeCloseTo(3, 5);
            expect(maxAbs(dsp.outputs.env)).toBe(0);
            expect(maxAbs(dsp.outputs.gr)).toBe(0);
            expect(dsp.leds.gainReduction).toBe(0);
        });

        it('reset clears envelopes, outputs, LED state, and owned input buffers', () => {
            configureFastCompressor(dsp);
            setProgram(dsp, 5);
            dsp.inputs.sidechain.fill(5);
            runBlocks(dsp, 20);

            dsp.reset();

            for (const buffer of Object.values(dsp.outputs)) expect(maxAbs(buffer)).toBe(0);
            for (const buffer of Object.values(dsp.inputs)) expect(maxAbs(buffer)).toBe(0);
            expect(dsp.leds).toEqual({ level: 0, gainReduction: 0, limit: 0 });
        });

        it('keeps input buffers stable across processing and clears them on reset', () => {
            configureFastCompressor(dsp);
            const inputs = { ...dsp.inputs };

            dsp.inputs.inL.fill(2);
            dsp.inputs.inR.fill(2);
            dsp.inputs.sidechain.fill(2);
            dsp.inputs.thresholdCV.fill(1);
            dsp.inputs.attackCV.fill(1);
            dsp.inputs.releaseCV.fill(1);
            dsp.inputs.makeupCV.fill(1);
            dsp.inputs.filterCV.fill(1);

            dsp.process();
            Object.entries(inputs).forEach(([name, buffer]) => expect(dsp.inputs[name]).toBe(buffer));

            dsp.reset();
            Object.entries(inputs).forEach(([name, buffer]) => expect(dsp.inputs[name]).toBe(buffer));
            for (const buffer of Object.values(dsp.inputs)) expect(maxAbs(buffer)).toBe(0);
        });
    });
});

describe('detector trim and progressive Vari-Mu', () => {
    function settle({ mode, over, detectorTrim = 0 }) {
        const dsp = compModule.createDSP({ sampleRate: 16000, bufferSize: 256 });
        Object.assign(dsp.params, { mode, threshold: 12 / 36, ratio: 1, attack: 0, release: 0, detector: 1, detectorTrim });
        dsp.onInputConnected('sidechain');
        dsp.inputs.sidechain.fill(5 * 10 ** ((-24 + over) / 20));
        dsp.inputs.inL.fill(0.5);
        for (let n = 0; n < 25; n++) dsp.process();
        return dsp;
    }
    it('trims the detector in dB independently of the audio and behaves identically to an upstream attenuator', () => {
        const reduced = settle({ mode: 0, over: 12, detectorTrim: -6 });
        const attenuated = settle({ mode: 0, over: 6 });
        expect(reduced.outputs.gr[255]).toBeCloseTo(attenuated.outputs.gr[255], 5);
        expect(reduced.outputs.outL[255]).toBeCloseTo(attenuated.outputs.outL[255], 6);
        expect(reduced.params.detectorTrim).toBe(-6);
    });
    it('increases effective ratio with level and recovers after the sidechain kick', () => {
        const reduction = over => settle({ mode: 2, over }).outputs.gr[255] * 3;
        expect(reduction(18) - reduction(12)).toBeGreaterThan(reduction(6) - reduction(0) + 1);
        expect(reduction(6)).toBeGreaterThan(0);
        const dsp = settle({ mode: 2, over: 18 });
        const compressed = dsp.outputs.outL[255];
        dsp.inputs.sidechain.fill(0);
        for (let n = 0; n < 20; n++) dsp.process();
        expect(dsp.outputs.outL[255]).toBeGreaterThan(compressed);
        expect(dsp.outputs.gr[255]).toBeLessThan(0.001);
    });
});

it('keeps high-note folded thirds below −60 dBc in Vari-Mu while coloring a low sustained tone', () => {
    function measure(hz, partial) {
        const rate = 48000, frames = 960;
        const dsp = compModule.createDSP({ sampleRate: rate, bufferSize: frames });
        Object.assign(dsp.params, { threshold: 1, ratio: 0, mode: 2 });
        for (let n = 0; n < 30; n++) {
            for (let i = 0; i < frames; i++) dsp.inputs.inL[i] = 4 * Math.sin(2*Math.PI*hz*(n*frames+i)/rate);
            dsp.process();
        }
        let x = 0, y = 0;
        for (let i = 0; i < frames; i++) {
            x += dsp.outputs.outL[i] * Math.cos(2*Math.PI*partial*i/rate);
            y += dsp.outputs.outL[i] * Math.sin(2*Math.PI*partial*i/rate);
        }
        return 2 * Math.hypot(x,y) / frames;
    }
    expect(measure(10000, 18000) / measure(10000, 10000)).toBeLessThan(0.001);
    expect(measure(400, 1200) / measure(400, 400)).toBeGreaterThan(0.004);
});

it('tracks the 10–90% rise and recovery times of Vari-Mu gain reduction', () => {
    const rate = 48000, size = 480;
    const dsp = compModule.createDSP({ sampleRate: rate, bufferSize: size });
    Object.assign(dsp.params, { mode: 2, threshold: 1/3, ratio: 1, detector: 1,
        attack: 2/3, release: Math.log(10) / Math.log(400) });
    dsp.onInputConnected('sidechain');
    const trace = new Float32Array(rate);
    for (let block = 0; block < 100; block++) {
        dsp.inputs.sidechain.fill(block < 50 ? 5 : 0);
        for (let i = 0; i < size; i++) dsp.inputs.inL[i] = 2 * Math.sin(2*Math.PI*1000*i/rate);
        dsp.process();
        trace.set(dsp.outputs.gr, block * size);
    }
    const plateau = trace[rate/2-1];
    const fall = trace.subarray(rate/2);
    const riseMs = 1000 * (trace.findIndex(v => v >= 0.9*plateau) - trace.findIndex(v => v >= 0.1*plateau)) / rate;
    const fallMs = 1000 * (fall.findIndex(v => v <= 0.1*plateau) - fall.findIndex(v => v <= 0.9*plateau)) / rate;
    expect(Math.abs(riseMs - 10*Math.log(9))).toBeLessThan(0.04);
    expect(Math.abs(fallMs - 100*Math.log(9))).toBeLessThan(0.04);
});

it('aligns the Vari-Mu dry signal to its 2× transformer path and preserves direct timing in Comp, Limit and Bypass', () => {
    for (const [mode, bypass, latency] of [[0,0,0],[1,0,0],[2,0,24],[2,1,0]]) {
        const dsp = compModule.createDSP({sampleRate:48000, bufferSize:128});
        Object.assign(dsp.params, { mode, bypass, mix: 0 });
        dsp.inputs.inL[0] = 2.5;
        dsp.process();
        expect(dsp.outputs.outL.findIndex(v => v !== 0)).toBe(latency);
        expect(dsp.outputs.outL[latency]).toBe(2.5);
    }
});

it('enters and leaves Vari-Mu on a held note without interrupting the linear program', () => {
    const dsp = compModule.createDSP({sampleRate:48000, bufferSize:128});
    Object.assign(dsp.params, { ratio: 0, mix: 1 });
    dsp.inputs.inL.fill(1);
    for (let b = 0; b < 20; b++) dsp.process();
    let previous = dsp.outputs.outL[127];
    for (const mode of [2, 0, 2, 1]) {
        dsp.params.mode = mode;
        for (let b = 0; b < 8; b++) {
            dsp.process();
            for (const v of dsp.outputs.outL) {
                expect(Math.abs(v - previous)).toBeLessThan(0.05);
                previous = v;
            }
        }
    }
});

it('crossfades the delayed Vari-Mu program to direct bypass without a phase-flip click', () => {
    const dsp = compModule.createDSP({sampleRate:48000, bufferSize:128});
    Object.assign(dsp.params, {mode:2, ratio:0, mix:0});
    const fill = b => {
        for (let i=0; i<128; i++) dsp.inputs.inL[i] = 4 * Math.cos(2*Math.PI*1000*((b-10)*128+i)/48000);
    };
    for (let b=0; b<10; b++) { fill(b); dsp.process(); }
    let last = dsp.outputs.outL[127];
    dsp.params.bypass = 1;
    for (let b=10; b<14; b++) {
        fill(b); dsp.process();
        for (const v of dsp.outputs.outL) {
            expect(Math.abs(v-last)).toBeLessThan(0.65);
            last = v;
        }
    }
    expect(dsp.outputs.outL).toEqual(dsp.inputs.inL);
});

describe('Desk compressor color', () => {
    function render(color, mode, frequency = 1000) {
        const dsp = compModule.createDSP({sampleRate: 48000, bufferSize: 480});
        Object.assign(dsp.params, {color, mode, ratio: 0, makeup: 0.4, threshold: 1, mix: 1});
        for (let i = 0; i < 480; i++) dsp.inputs.inL[i] = 4.5 * Math.sin(2 * Math.PI * frequency * i / 48000);
        runBlocks(dsp, 40);
        return dsp.outputs.outL;
    }
    function amplitude(a, harmonic) {
        let re = 0, im = 0;
        for (let i = 0; i < a.length; i++) {
            const angle = 2 * Math.PI * harmonic * i / 48;
            re += a[i] * Math.cos(angle);
            im += a[i] * Math.sin(angle);
        }
        return 2 * Math.hypot(re, im) / a.length;
    }
    it('retains both historical transfers via Follow and allows explicit clean/valve voicing', () => {
        expect(render(0, 0)).toEqual(render(1, 0));
        expect(amplitude(render(0, 2), 3)).toBeCloseTo(amplitude(render(3, 2), 3), 3);
        expect(render(1, 2)).toEqual(render(1, 0));
    });
    it('adds a distinct VCA-like third harmonic at comparable fundamental level', () => {
        const clean = render(1, 0), dbx = render(2, 0), valve = render(3, 0);
        expect(amplitude(dbx, 3)).toBeGreaterThan(0.03);
        expect(amplitude(dbx, 3)).toBeGreaterThan(amplitude(valve, 3) * 1.25);
        expect(amplitude(dbx, 1) / amplitude(clean, 1)).toBeGreaterThan(0.85);
    });
});

it('slews a live parallel-mix change while retaining the first-block setting', () => {
    const dsp = compModule.createDSP({sampleRate:48000, bufferSize:128});
    Object.assign(dsp.params, {mix:0, ratio:0, makeup:0, color:1});
    dsp.inputs.inL.fill(2);
    dsp.process();
    dsp.params.mix = 1;
    dsp.process();
    expect(dsp.outputs.outL[0]).toBeGreaterThan(1.98);
    expect(dsp.outputs.outL[127]).toBeLessThan(1.98);
});

it.each([2,3])('rejects sustained asymmetric bus bias in explicit color %i', color => {
    const dsp = compModule.createDSP({sampleRate:48000, bufferSize:480});
    Object.assign(dsp.params, {color, threshold:1, ratio:0, mix:1, makeup:0.4});
    for (let i = 0; i < 480; i++) dsp.inputs.inL[i] = 1 + 3 * Math.sin(2*Math.PI*i/48);
    runBlocks(dsp, 200);
    expect(Math.abs(dsp.outputs.outL.reduce((s,x) => s+x,0) / 480)).toBeLessThan(0.002);
});

it.each(['bypass', 'mix', 'color'])('does not recall a previous bus offset after silence with %s disabled', control => {
    const dsp = compModule.createDSP({sampleRate:48000, bufferSize:128});
    Object.assign(dsp.params, {color:2, ratio:0, makeup:.4, threshold:1, mix:1});
    dsp.inputs.inL.fill(3);
    runBlocks(dsp, 400);
    dsp.params[control] = control === 'bypass' ? 1 : 0;
    dsp.inputs.inL.fill(0);
    runBlocks(dsp, 600);
    dsp.params[control] = {bypass:0, mix:1, color:2}[control];
    let peak = 0;
    for (let b = 0; b < 64; b++) {
        dsp.process();
        for (const sample of dsp.outputs.outL) peak = Math.max(peak, Math.abs(sample));
    }
    expect(peak).toBeLessThan(1e-6);
});

describe('bus output overload', () => {
    it.each([[1, 1], [0, 0], [0, .37], [0, 1]])(
        'protects both channels after mixing at Bypass %i and Mix %f without an attack delay',
        (bypass, mix) => {
            const values = [.0625, .125, 4, 4.49, 4.5, 4.75, 5, 6, 8, 10, 5, NaN, Infinity, 1.25];
            const d = compModule.createDSP({sampleRate: 48000, bufferSize: values.length});
            Object.assign(d.params, {color: 1, threshold: 1, ratio: 0, makeup: .4, bypass, mix});
            d.onInputConnected('inR');
            d.inputs.inL.set(values);
            d.inputs.inR.set(values.map(x => -x));
            d.process();
            const left = d.outputs.outL, right = d.outputs.outR;
            for (let i = 0; i < 5; i++) {
                expect(left[i]).toBe(d.inputs.inL[i]);
                expect(right[i]).toBe(d.inputs.inR[i]);
            }
            expect([...left.subarray(5, 10)]).toEqual([4.7236068, 4.85355339, 4.97434165, 4.99497475, 4.99794660].map(x => expect.closeTo(x, 5)));
            for (let i = 5; i <= 10; i++) expect(right[i]).toBe(-left[i]);
            expect(left[5]).toBeLessThan(left[6]);
            expect(left[6]).toBeLessThan(left[7]);
            expect(left[7]).toBeLessThan(left[8]);
            expect(left[8]).toBeLessThan(left[9]);
            expect(left[10]).toBe(left[6]);
            expect(Array.from(left.subarray(11))).toEqual([0, 0, 1.25]);
            expect(d.leds.limit).toBe(1);
            expect(d.leds.level).toBeCloseTo(left[9] / 5, 6);
            if (bypass) {
                expect(d.outputs.gr.every(x => x === 0)).toBe(true);
                expect(d.outputs.env.every(x => x === 0)).toBe(true);
            }
        }
    );

    it('feeds raw 10 V into both the program and external-sidechain detector', () => {
        function reduction(volts, external) {
            const d = compModule.createDSP({sampleRate: 48000, bufferSize: 128});
            Object.assign(d.params, {mode: 1, color: 1, threshold: 1, makeup: 0, attack: 0, release: 0});
            d.inputs.inL.fill(external ? 1 : volts);
            if (external) { d.onInputConnected('sidechain'); d.inputs.sidechain.fill(volts); }
            runBlocks(d, 50);
            return d.outputs.gr[127];
        }
        for (const port of ['inL', 'inR', 'sidechain']) {
            expect(compModule.ui.inputs.find(input => input.port === port).voltage).toEqual({min: -10, max: 10, normal: 0});
        }
        const expected = (20 * Math.log10(2)) * (1 - 1 / 20) / 3;
        expect(reduction(5, false)).toBe(0);
        expect(reduction(10, false)).toBeCloseTo(expected, 5);
        expect(reduction(10, true)).toBe(reduction(10, false));
    });

    it('recovers from a sustained hot dry leg without winding up either colored wet servo', () => {
        const d = compModule.createDSP({sampleRate: 48000, bufferSize: 128});
        Object.assign(d.params, {color: 2, threshold: 1, ratio: 0, makeup: .4, mix: .1});
        setProgram(d, 10, -10);
        runBlocks(d, 375);
        setProgram(d, 0);
        runBlocks(d, 60);
        expect(maxAbs(d.outputs.outL)).toBeLessThan(.001);
        expect(maxAbs(d.outputs.outR)).toBeLessThan(.001);
    });

    it('reduces folded power on a 6 V coherent sine while keeping the clean path causal', () => {
        const n = 8192, bin = 171;
        const d = compModule.createDSP({sampleRate: 48000, bufferSize: n});
        Object.assign(d.params, {bypass: 1});
        for (let i = 0; i < n; i++) d.inputs.inL[i] = 6 * Math.sin(2 * Math.PI * bin * i / n);
        d.process();
        function foldedPowerDb(samples) {
            const energy = samples.reduce((sum, x) => sum + x * x / n, 0);
            let inBand = 0, fundamental;
            for (let h = 1; h * bin < n / 2; h++) {
                let re = 0, im = 0;
                for (let i = 0; i < n; i++) {
                    const phase = 2 * Math.PI * bin * h * i / n;
                    re += samples[i] * Math.cos(phase);
                    im += samples[i] * Math.sin(phase);
                }
                const power = 2 * (re * re + im * im) / (n * n);
                inBand += power;
                if (h === 1) fundamental = power;
            }
            return 10 * Math.log10((energy - inBand) / fundamental);
        }
        const hard = d.inputs.inL.map(x => Math.max(-5, Math.min(5, x)));
        expect(foldedPowerDb(d.outputs.outL)).toBeLessThan(foldedPowerDb(hard) - 8);
    });
});
