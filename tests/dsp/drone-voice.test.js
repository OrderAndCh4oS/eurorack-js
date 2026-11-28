import { describe, expect, it } from 'vitest';
import drone from '../../src/js/modules/drone-voice/index.js';

function create(params = {}) {
    const dsp = drone.createDSP({ sampleRate: 16000, bufferSize: 160 });
    Object.assign(dsp.params, params);
    return dsp;
}

function run(dsp, blocks) {
    for (let b = 0; b < blocks; b++) dsp.process();
    return dsp.outputs.outL.slice();
}

const peak = data => Math.max(...data.map(Math.abs));

describe('stereo drone voice', () => {
    it('sounds without patching, recalls a seed and keeps its root at one volt per octave', () => {
        const dsp = create({ seed: 25, mix: 0 });
        const initial = run(dsp, 60);
        expect(peak(initial)).toBeGreaterThan(0.2);
        expect(dsp.outputs.outR).not.toEqual(initial);
        dsp.reset(); expect(run(dsp, 60)).toEqual(initial);
        const frequencies = dsp.getVoiceFrequencies();
        dsp.params.scan = 1;
        run(dsp, 100);
        expect(dsp.getVoiceFrequencies()).toEqual(frequencies);
        dsp.inputs.vOct.fill(1); run(dsp, 100);
        expect(dsp.getVoiceFrequencies()[0]).toBeCloseTo(2 * frequencies[0], 5);
        dsp.params.seed = 3; run(dsp, 50);
        expect(dsp.getVoiceFrequencies()[1]).not.toEqual(2 * frequencies[1]);
    });
    it.each([0, 1])('retains a bounded ringing tail after VCA closure in engine %i', engine => {
        const dsp = create({ engine, source: 0, mix: 1, feedback: -0.95, time: 0.3 });
        run(dsp, 20);
        dsp.inputs.inL[0] = 5;
        dsp.process();
        dsp.inputs.inL.fill(0);
        dsp.inputs.levelCv.fill(0);
        let tail = 0;
        for (let i = 0; i < 80; i++) {
            dsp.process();
            tail = Math.max(tail, peak(dsp.outputs.outL));
            expect(peak(dsp.outputs.outR)).toBe(0);
        }
        expect(tail).toBeGreaterThan(0.005);
        dsp.params.level = 0; run(dsp, 100);
        expect(peak(dsp.outputs.outL)).toBeLessThan(0.00001);
        dsp.reset();
        expect(dsp.inputs.levelCv.every(x => x === 5)).toBe(true);
        expect(dsp.leds).toEqual({ left: 0, right: 0 });
    });
    it('changes the pitch distribution with Spread and Morph CV and the weights with Scan CV', () => {
        const dsp = create({ mix: 0 });
        const initial = run(dsp, 50), pitches = dsp.getVoiceFrequencies();
        dsp.inputs.scanCv.fill(4); run(dsp, 50);
        expect(dsp.getVoiceFrequencies()).toEqual(pitches);
        expect(dsp.outputs.outL).not.toEqual(initial);
        dsp.inputs.morphCv.fill(2); dsp.inputs.spreadCv.fill(2); run(dsp, 50);
        expect(dsp.getVoiceFrequencies()[0]).toBe(pitches[0]);
        expect(dsp.getVoiceFrequencies()[5]).not.toBe(pitches[5]);
    });
});

it('recovers immediately from non-finite cable samples without poisoning the swarm or delay state', () => {
    const dsp = create();
    for (const port of Object.values(dsp.inputs)) {
        port[0] = NaN; port[1] = Infinity; port[8] = -Infinity;
    }
    dsp.process();
    for (const out of Object.values(dsp.outputs)) expect(out.every(Number.isFinite)).toBe(true);
    for (const port of Object.values(dsp.inputs)) port.fill(0);
    dsp.inputs.levelCv.fill(5);
    const recovered = run(dsp, 100);
    expect(peak(recovered)).toBeGreaterThan(0.3);
    expect(dsp.getVoiceFrequencies().every(Number.isFinite)).toBe(true);
});
