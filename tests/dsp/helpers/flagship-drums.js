import { expect, it } from 'vitest';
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
