import { expect, it, vi } from 'vitest';
export const sampleRate = 48000;
export function render(module, params = {}, cv = {}, port = 'trig', frames = 24000) {
    const d = module.createDSP({ sampleRate, bufferSize: frames });
    Object.assign(d.params, params);
    for (const [key, value] of Object.entries(cv)) d.inputs[key].fill(value);
    d.inputs[port][0] = 1;
    d.process();
    return d.outputs;
}
export function rms(data, start = 0, end = data.length) {
    let energy = 0;
    for (let i = start; i < end; i++) energy += data[i] ** 2;
    return Math.sqrt(energy / (end - start));
}
export function drumContract(module, output) {
    it('rests the drive during silence and wakes on the same sample after its tail', () => {
        const blockSize = 128;
        const total = blockSize * 1000;
        const chunked = module.createDSP({ sampleRate, bufferSize: blockSize });
        const continuous = module.createDSP({ sampleRate, bufferSize: total });
        for (const voice of [chunked, continuous]) {
            for (const name of ['decay', 'body', 'wireDecay']) {
                if (name in voice.params) voice.params[name] = 0;
            }
            if ('mode' in voice.params) voice.params.mode = 2;
        }
        const sqrt = vi.spyOn(Math, 'sqrt');
        try {
            chunked.process();
            expect(sqrt.mock.calls.length).toBe(0);
        } finally {
            sqrt.mockRestore();
        }
        // A single long render keeps processing through the quiet interval between these hits.
        // Move each CV, include a held gate, and restart with a different velocity on the last block.
        const lastHit = total - blockSize + 7;
        const cvInputs = Object.entries(continuous.inputs)
            .filter(([name]) => name.endsWith('CV') || name === 'vOct')
            .map(([, buffer]) => buffer);
        for (let i = 0; i < total; i++) {
            continuous.inputs.trig[i] = (i >= 11 && i < 20) || i >= lastHit ? 10 : 0;
            if (continuous.inputs.rimTrig) continuous.inputs.rimTrig[i] = i === lastHit - 23 ? 10 : 0;
            continuous.inputs.vel[i] = i < lastHit ? 2 : 8;
            for (const input of cvInputs) input[i] = ((i % 97) / 97 - 0.5) * 1.5;
        }
        continuous.process();
        for (let i = 0; i < total; i += blockSize) {
            for (const name of Object.keys(chunked.inputs)) {
                chunked.inputs[name].set(continuous.inputs[name].subarray(i, i + blockSize));
            }
            chunked.process();
            for (const name of Object.keys(chunked.outputs)) {
                const reference = continuous.outputs[name].subarray(i, i + blockSize);
                expect(chunked.outputs[name].every((v, j) => v === reference[j])).toBe(true);
            }
        }
        expect(rms(chunked.outputs[output])).toBeGreaterThan(0.001);
    });
    it('preserves panel slew during silence before a mid-block strike', () => {
        const resting = module.createDSP({ sampleRate, bufferSize: 128 });
        const reference = module.createDSP({ sampleRate, bufferSize: 128 });
        for (const voice of [resting, reference]) {
            voice.process();
            for (const knob of module.ui.knobs) voice.params[knob.param] = 1 - knob.default;
            voice.inputs.vel.fill(0);
        }
        // A silent zero-velocity edge exercises the active sample loop in the reference.
        reference.inputs.trig[0] = 10;
        for (let i = 0; i < 3; i++) {
            resting.process();
            reference.process();
        }
        for (const voice of [resting, reference]) {
            voice.inputs.trig.fill(0);
            voice.inputs.trig[3] = 10;
            voice.inputs.vel.fill(8);
            voice.process();
        }
        for (const name of Object.keys(reference.outputs)) expect(resting.outputs[name]).toEqual(reference.outputs[name]);
    });
    it('latches velocity on an exact threshold edge, resets deterministically and fills finite voltage buffers', () => {
        const d = module.createDSP({ sampleRate, bufferSize: 128 });
        const out = d.outputs[output];
        expect(Array.from(d.inputs.vel)).toEqual(Array(128).fill(10));
        d.inputs.trig.fill(0.99);
        d.process();
        expect(rms(out)).toBe(0);
        d.inputs.trig.fill(1);
        d.process();
        const first = out.slice();
        expect(rms(first)).toBeGreaterThan(0.001);
        expect(d.leds.active).toBeGreaterThan(0);
        d.reset();
        d.inputs.trig.fill(1);
        d.process();
        expect(out).toEqual(first);
        const reference = module.createDSP({ sampleRate, bufferSize: 128 });
        reference.inputs.trig.fill(1);
        reference.process();
        d.inputs.vel.fill(0);
        for (let j = 0; j < 12; j++) {
            d.process();
            reference.process();
            expect(out).toEqual(reference.outputs[output]);
        }
        d.reset();
        d.inputs.vel.fill(0);
        d.inputs.trig[2] = 10;
        d.process();
        expect(rms(out)).toBe(0);
        for (const input of Object.values(d.inputs)) input.fill(NaN);
        d.process();
        expect(out.every((v) => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
    });
    it('changes loudness and normalized attack shape between ghost and accented strikes', () => {
        const soft = render(module, {}, { vel: 2 })[output];
        const hard = render(module, {}, { vel: 10 })[output];
        const gain = rms(hard) / rms(soft);
        expect(gain).toBeGreaterThan(1.8);
        let delta = 0;
        for (let i = 0; i < 960; i++) delta += (hard[i] - soft[i] * gain) ** 2;
        expect(Math.sqrt(delta / 960) / rms(hard, 0, 960)).toBeGreaterThan(0.035);
    });
    it('responds to each declared continuous control', () => {
        for (const k of module.ui.knobs) {
            const a = render(module, { [k.param]: 0 })[output],
                b = render(module, { [k.param]: 1 })[output];
            const diff = a.map((v, i) => v - b[i]);
            expect(rms(diff), k.param).toBeGreaterThan(0.002);
        }
    });
}
