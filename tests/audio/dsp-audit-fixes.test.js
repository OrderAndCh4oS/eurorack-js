import { describe, expect, it, vi } from 'vitest';
import { createSlew, createControlSmoother } from '../../src/js/utils/slew.js';
import { wrapPhase } from '../../src/js/utils/oscillator.js';
import { createRealFft } from '../../src/js/utils/fft.js';
import { clamp, expMap } from '../../src/js/utils/math.js';
import { softLimitVoltage } from '../../src/js/utils/voltage.js';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';
import granulitaModule from '../../src/js/modules/granulita/index.js';
import dlyModule from '../../src/js/modules/dly/index.js';
import flangerModule from '../../src/js/modules/flanger/index.js';
import chorusModule from '../../src/js/modules/chorus/index.js';
import vcfModule from '../../src/js/modules/vcf/index.js';
import phaserModule from '../../src/js/modules/phaser/index.js';
import loopModule from '../../src/js/modules/loop/index.js';
import verbModule from '../../src/js/modules/verb/index.js';
import lpgModule from '../../src/js/modules/lpg/index.js';
import vocoderModule from '../../src/js/modules/vocoder/index.js';
import resbankModule from '../../src/js/modules/resbank/index.js';
import droneVoiceModule from '../../src/js/modules/drone-voice/index.js';
import analogVcfModule from '../../src/js/modules/analog-vcf/index.js';
import recModule from '../../src/js/modules/rec/index.js';
import joystickModule from '../../src/js/modules/joystick/index.js';
import { cleanupRenderedModule, renderModule, syncParamToModuleUI } from '../../src/js/ui/renderer.js';

function maxAbs(buffer) {
    let peak = 0;
    for (let i = 0; i < buffer.length; i++) {
        const value = Math.abs(buffer[i]);
        if (value > peak) peak = value;
    }
    return peak;
}

function allFinite(buffer) {
    for (let i = 0; i < buffer.length; i++) {
        if (!Number.isFinite(buffer[i])) return false;
    }
    return true;
}

describe('Audio utilities audit fixes', () => {
    it('createSlew resists NaN inputs and flushes tiny zero-decaying tails to exact 0', () => {
        const slew = createSlew({ sampleRate: 48000, timeMs: 1 });
        slew.process(3);
        const afterNaN = slew.process(Number.NaN);
        expect(Number.isFinite(afterNaN)).toBe(true);
        const recovered = slew.process(2);
        expect(Number.isFinite(recovered)).toBe(true);
        expect(recovered).toBeGreaterThan(0);

        slew.reset(1e-16);
        expect(slew.process(0)).toBe(0);
    });

    it('createControlSmoother validates sampleRate/timeMs and resists NaN targets', () => {
        expect(() => createControlSmoother(0, ['mix'])).toThrow(/sampleRate/);
        expect(() => createControlSmoother(48000, ['mix'], 0)).toThrow(/timeMs/);
        expect(() => createControlSmoother(48000, ['mix'], Number.NaN)).toThrow(/timeMs/);

        const smoother = createControlSmoother(48000, ['mix'], 5);
        smoother.prepare({ mix: 0.5 });
        expect(smoother.values.mix).toBe(0.5);
        smoother.prepare({ mix: Number.NaN });
        smoother.advance();
        expect(Number.isFinite(smoother.values.mix)).toBe(true);
        expect(smoother.values.mix).toBe(0.5);
    });

    it('wrapPhase always returns [0, 1) including tiny negatives and non-finite inputs', () => {
        const wrapped = wrapPhase(-1e-17);
        expect(wrapped).toBeGreaterThanOrEqual(0);
        expect(wrapped).toBeLessThan(1);
        expect(wrapPhase(Number.NaN)).toBe(0);
        expect(wrapPhase(Number.POSITIVE_INFINITY)).toBe(0);
        expect(wrapPhase(Number.NEGATIVE_INFINITY)).toBe(0);
    });

    it('createRealFft.analyzeCircular wraps modulo samples.length and handles negative writeIndex', () => {
        const size = 64;
        const bin = 8;
        const ring = new Float32Array(size * 2);
        for (let i = 0; i < ring.length; i++) {
            ring[i] = 5 * Math.sin((2 * Math.PI * bin * i) / size);
        }
        const fft = createRealFft({ size });
        const outNeg = new Float32Array(size / 2);
        const outPos = new Float32Array(size / 2);
        fft.analyzeCircular(ring, -16, outNeg);
        fft.analyzeCircular(ring, 112, outPos);

        expect(allFinite(outNeg)).toBe(true);
        expect(outNeg[bin]).toBeCloseTo(0, 1);
        expect(outPos[bin]).toBeCloseTo(0, 1);
    });

    it('clamp, expMap, and softLimitVoltage handle non-finite values and bounds safely', () => {
        expect(() => clamp(0.5, Number.NaN, 1)).toThrow(/finite/);
        expect(() => clamp(0.5, 0, Number.POSITIVE_INFINITY)).toThrow(/finite/);
        expect(clamp(Number.NaN, 0, 1)).toBe(0);
        expect(() => expMap(0.5, 1, Number.POSITIVE_INFINITY)).toThrow(/finite/);
        expect(expMap(Number.NaN, 20, 20000)).toBe(20);
        expect(softLimitVoltage(4.9, 5, Number.NaN)).toBeGreaterThan(4.8);
        expect(Number.isFinite(softLimitVoltage(4.9, 5, Number.NaN))).toBe(true);
    });

    it('encodeWav validates sampleRate/totalSamples and tolerates mismatched buffersR or NaN samples', async () => {
        expect(() => encodeWav([new Float32Array(4)], [new Float32Array(4)], 0)).toThrow(/sampleRate/);
        expect(() => encodeWav([new Float32Array(4)], [new Float32Array(4)], 48000, Number.NaN)).toThrow(/totalSamples/);

        const left = new Float32Array([5, Number.NaN, -5, 2.5]);
        const shortRight = new Float32Array([2.5]);
        const blob = encodeWav([left], [shortRight], 48000);
        const arrayBuffer = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsArrayBuffer(blob);
        });
        const view = new DataView(arrayBuffer);
        expect(view.getUint32(40, true)).toBe(16);
        expect(view.getInt16(44, true)).toBe(0x7fff);
        expect(view.getInt16(48, true)).toBe(0);
    });
});

describe('DSP P0/P1 NaN resilience and crash protection', () => {
    it('granulita survives NaN CV inputs without throwing TypeError and recovers', () => {
        const dsp = granulitaModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        dsp.params.hitMode = 2;
        dsp.params.count = 0.5;
        dsp.params.length = 0.2;
        dsp.inputs.inL.fill(2);
        dsp.inputs.hit[0] = 5;
        dsp.inputs.pitchCV.fill(Number.NaN);
        dsp.inputs.lengthCV.fill(Number.NaN);
        dsp.inputs.blendCV.fill(Number.NaN);
        dsp.inputs.chordCV.fill(Number.NaN);
        dsp.inputs.voiceCV.fill(Number.NaN);
        dsp.inputs.verbCV.fill(Number.NaN);

        expect(() => dsp.process()).not.toThrow();
        expect(allFinite(dsp.outputs.outL)).toBe(true);
        expect(allFinite(dsp.outputs.outR)).toBe(true);

        dsp.inputs.hit.fill(0);
        dsp.inputs.lengthCV.fill(0);
        dsp.inputs.pitchCV.fill(0);
        dsp.inputs.blendCV.fill(0);
        dsp.inputs.chordCV.fill(0);
        dsp.inputs.voiceCV.fill(0);
        dsp.inputs.verbCV.fill(0);
        dsp.inputs.countCV.fill(0);
        expect(() => dsp.process()).not.toThrow();
        expect(allFinite(dsp.outputs.outL)).toBe(true);
    });

    it('dly, flanger, and chorus survive NaN CV/params without throwing or latching', () => {
        const dly = dlyModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        dly.inputs.audio.fill(2);
        dly.inputs.timeCV.fill(Number.NaN);
        dly.inputs.feedbackCV.fill(Number.NaN);
        dly.inputs.mixCV.fill(Number.NaN);
        expect(() => dly.process()).not.toThrow();
        expect(allFinite(dly.outputs.out)).toBe(true);

        const flanger = flangerModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        flanger.params.rate = Number.NaN;
        flanger.params.depth = Number.NaN;
        flanger.params.feedback = Number.NaN;
        flanger.params.mix = Number.NaN;
        flanger.inputs.inL.fill(Number.NaN);
        expect(() => flanger.process()).not.toThrow();
        expect(allFinite(flanger.outputs.outL)).toBe(true);
        flanger.params.rate = 0.3;
        flanger.params.depth = 0.5;
        flanger.params.feedback = 0.5;
        flanger.params.mix = 0.5;
        flanger.inputs.inL.fill(2.5);
        expect(() => flanger.process()).not.toThrow();
        expect(allFinite(flanger.outputs.outL)).toBe(true);
        expect(maxAbs(flanger.outputs.outL)).toBeGreaterThan(0.5);

        const chorus = chorusModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        chorus.params.rate = Number.NaN;
        chorus.params.depth = Number.NaN;
        chorus.params.mix = Number.NaN;
        chorus.inputs.inL.fill(Number.NaN);
        expect(() => chorus.process()).not.toThrow();
        expect(allFinite(chorus.outputs.outL)).toBe(true);
        chorus.params.rate = 0.3;
        chorus.params.depth = 0.5;
        chorus.params.mix = 0.5;
        chorus.inputs.inL.fill(2.5);
        expect(() => chorus.process()).not.toThrow();
        expect(allFinite(chorus.outputs.outL)).toBe(true);
        expect(maxAbs(chorus.outputs.outL)).toBeGreaterThan(0.5);
    });

    it('vcf, phaser, and loop do not permanently NaN-latch on a NaN input sample', () => {
        const vcf = vcfModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        vcf.inputs.audio[0] = Number.NaN;
        vcf.inputs.cutoffCV[0] = Number.NaN;
        vcf.inputs.resCV[0] = Number.NaN;
        vcf.process();
        expect(allFinite(vcf.outputs.lpf)).toBe(true);

        vcf.inputs.cutoffCV.fill(0);
        vcf.inputs.resCV.fill(0);
        for (let i = 0; i < 128; i++) vcf.inputs.audio[i] = 3 * Math.sin(i * 0.1);
        vcf.process();
        expect(allFinite(vcf.outputs.lpf)).toBe(true);
        expect(maxAbs(vcf.outputs.lpf)).toBeGreaterThan(0.2);

        const phaser = phaserModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        phaser.inputs.inL[0] = Number.NaN;
        phaser.process();
        expect(allFinite(phaser.outputs.outL)).toBe(true);
        for (let i = 0; i < 128; i++) phaser.inputs.inL[i] = 3 * Math.sin(i * 0.1);
        phaser.process();
        expect(allFinite(phaser.outputs.outL)).toBe(true);
        expect(maxAbs(phaser.outputs.outL)).toBeGreaterThan(0.5);

        const loop = loopModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        loop.params.record = 1;
        loop.inputs.in.fill(2);
        loop.inputs.in[5] = Number.NaN;
        loop.process();
        loop.params.record = 0;
        loop.inputs.in.fill(0);
        loop.process();
        expect(allFinite(loop.outputs.out)).toBe(true);
        expect(Number.isFinite(loop.getBufferSample(5))).toBe(true);
    });

    it('recursive filter and reverb tails flush tiny sub-1e-24 states to exact 0', () => {
        const checkFlush = (mod, inputKey, outputKey, extraSetup) => {
            const dsp = mod.createDSP({ sampleRate: 48000, bufferSize: 128 });
            extraSetup?.(dsp);
            dsp.inputs[inputKey][0] = 1e-26;
            dsp.process();
            dsp.inputs[inputKey].fill(0);
            for (let b = 0; b < 4; b++) dsp.process();
            const peak = maxAbs(dsp.outputs[outputKey]);
            expect(peak, `${mod.id} left subnormal residual ${peak}`).toBe(0);
        };

        checkFlush(vcfModule, 'audio', 'lpf');
        checkFlush(phaserModule, 'inL', 'outL');
        checkFlush(verbModule, 'audioL', 'outL', dsp => { dsp.params.mix = 1; });
        checkFlush(granulitaModule, 'inL', 'outL', dsp => { dsp.params.blend = 1; dsp.params.verb = 0.5; });
        checkFlush(lpgModule, 'audio', 'out', dsp => { dsp.params.mode = 2; dsp.params.level = 1; });
        checkFlush(vocoderModule, 'modulator', 'out', dsp => { dsp.inputs.carrier.fill(1); });
        checkFlush(resbankModule, 'audio', 'mix', dsp => { dsp.onInputConnected('audio'); dsp.params.model = 0; });
        checkFlush(droneVoiceModule, 'inL', 'outL', dsp => { dsp.params.source = 0; dsp.params.mix = 1; });
        checkFlush(analogVcfModule, 'inL', 'outL', dsp => { dsp.params.mode = 1; });
    });
});

describe('Telemetry, custom renderer sync, and hidden-rack RAF gating', () => {
    it('declares worklet-mutated transport params in rec and joystick telemetry', () => {
        expect(recModule.telemetry.params).toContain('record');
        expect(joystickModule.telemetry.params).toContain('record');
        expect(joystickModule.telemetry.params).toContain('play');
    });

    it('syncs lpg mode button bank through syncParamToModuleUI', () => {
        const dsp = lpgModule.createDSP({ sampleRate: 48000, bufferSize: 128 });
        const onParamChange = vi.fn();
        const panel = renderModule(lpgModule, 'lpg_sync', { dsp, onParamChange });
        try {
            syncParamToModuleUI(panel, 'lpg_sync', 'mode', 2);
            const active = panel.querySelector('.lpg-mode-bank .octave-btn.active');
            expect(active?.dataset.value).toBe('2');
        } finally {
            cleanupRenderedModule(panel);
        }
    });

    it('skips toolkit.animate draw callbacks while an ancestor container is hidden', () => {
        const queued = [];
        const origRaf = globalThis.requestAnimationFrame;
        const origCancel = globalThis.cancelAnimationFrame;
        globalThis.requestAnimationFrame = cb => {
            queued.push(cb);
            return queued.length;
        };
        globalThis.cancelAnimationFrame = () => {};

        const rack = document.createElement('div');
        rack.id = 'rackView';
        document.body.appendChild(rack);

        const draw = vi.fn();
        const def = {
            id: 'anim-test',
            name: 'ANIM',
            hp: 4,
            color: 'module-color-one',
            category: 'utility',
            telemetry: { fields: [], methods: [] },
            ui: { leds: [], knobs: [], switches: [], inputs: [], outputs: [] },
            render(container, { toolkit }) {
                toolkit.animate(draw);
            }
        };

        const panel = renderModule(def, 'anim_1', { dsp: { params: {} } });
        rack.appendChild(panel);
        try {
            // Visible: draw runs on tick
            queued.shift()();
            expect(draw).toHaveBeenCalledTimes(1);

            // Hidden rack: draw is skipped
            rack.hidden = true;
            queued.shift()();
            expect(draw).toHaveBeenCalledTimes(1);

            // Visible again: draw resumes
            rack.hidden = false;
            queued.shift()();
            expect(draw).toHaveBeenCalledTimes(2);
        } finally {
            cleanupRenderedModule(panel);
            rack.remove();
            globalThis.requestAnimationFrame = origRaf;
            globalThis.cancelAnimationFrame = origCancel;
        }
    });
});
