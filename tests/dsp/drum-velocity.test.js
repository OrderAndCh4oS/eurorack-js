import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import kick from '../../src/js/modules/kick/index.js';
import snare from '../../src/js/modules/snare/index.js';
import hat from '../../src/js/modules/hat/index.js';

const legacyHashes = {
    kick: '06eac70308798c4ccdeabf8a6d2284a6312706dc859f77a6ce818d154e3484b7',
    snare: '3ecea5acab482916e22a7d91d8b4cb025beb9b2f8c618f3f6c1abe0df1fb4592',
    hat: 'fc4f791201c6777f4064b87d96ee952c92fc96f6a201de1efe2596a4c8e2ba6f'
};
function hit(definition, model, volts, tailVolts = volts) {
    const dsp = definition.createDSP({ sampleRate: 48000, bufferSize: 128 });
    dsp.params.model = model;
    const result = [];
    const trigger = dsp.inputs.trigger ?? dsp.inputs.trigOpen;
    for (let block = 0; block < 48; block++) {
        trigger.fill(0);
        if (block === 0) trigger[127] = 1;
        dsp.inputs.vel.fill(block === 0 ? volts : tailVolts);
        dsp.process();
        result.push(...dsp.outputs.out);
    }
    return result;
}
const energy = samples => samples.reduce((sum, v) => sum + v * v, 0);
describe.each([kick, snare, hat])('$id strike dynamics', definition => {
    it('replays the pre-upgrade default exactly, with a full normalled strike', () => {
        const dsp = definition.createDSP({ sampleRate: 48000, bufferSize: 128 });
        expect(definition.ui.inputs.find(port => port.id === 'vel').voltage.normal).toBe(10);
        const hash = createHash('sha256');
        for (let b = 0; b < 64; b++) {
            const trigger = dsp.inputs.trigger ?? dsp.inputs.trigOpen;
            trigger.fill(0);
            if (b % 17 === 0) trigger[31] = 10;
            dsp.process();
            hash.update(new Uint8Array(dsp.outputs.out.buffer));
        }
        expect(hash.digest('hex')).toBe(legacyHashes[definition.id]);
    });
    it.each([0, 1])('samples and clamps velocity at the edge in model %i', model => {
        expect(hit(definition, model, -1).every(v => v === 0)).toBe(true);
        const soft = hit(definition, model, 2.5);
        const full = hit(definition, model, 10);
        expect(hit(definition, model, 2.5, 10)).toEqual(soft);
        expect(hit(definition, model, 15)).toEqual(full);
        expect(energy(soft)).toBeLessThan(energy(hit(definition, model, 5)));
        expect(energy(hit(definition, model, 5))).toBeLessThan(energy(full));
        if (model === 1) {
            const gain = Math.sqrt(energy(soft) / energy(full));
            expect(energy(soft.map((v, i) => v - gain * full[i])) / energy(soft)).toBeGreaterThan(0.0005);
            expect(full.every(v => Number.isFinite(v) && Math.abs(v) <= 5)).toBe(true);
        }
    });
});
it.each([0, 1])('a silent closed edge chokes the ringing open hat in model %i', model => {
    const dsp = hat.createDSP({ sampleRate: 48000, bufferSize: 128 });
    dsp.params.model = model;
    dsp.inputs.trigOpen[127] = 1;
    dsp.process();
    dsp.inputs.vel.fill(0);
    dsp.inputs.trigOpen.fill(0);
    dsp.inputs.trigClosed[0] = 1;
    dsp.process();
    expect(dsp.outputs.out.every(v => v === 0)).toBe(true);
});

it.each([kick, snare])('keeps the modeled $id centered over repeated strikes', def => {
    const dsp = def.createDSP({sampleRate: 48000, bufferSize: 128});
    dsp.params.model = 1;
    let sum = 0, count = 0;
    for (let b = 0; b < 1500; b++) {
        for (let i = 0; i < 128; i++) dsp.inputs.trigger[i] = (b * 128 + i) % 12000 === 0 ? 10 : 0;
        dsp.process();
        if (b >= 750) {
            for (const x of dsp.outputs.out) sum += x;
            count += 128;
        }
    }
    expect(Math.abs(sum / count)).toBeLessThan(.002);
});

it.each([kick, snare, hat])('applies $id model selection to the next strike without retriggering an old tail', def => {
    const reference = def.createDSP({sampleRate:48000, bufferSize:128});
    const changed = def.createDSP({sampleRate:48000, bufferSize:128});
    for (const d of [reference,changed]) (d.inputs.trigger ?? d.inputs.trigOpen)[0]=10;
    reference.process(); changed.process();
    for (const d of [reference,changed]) (d.inputs.trigger ?? d.inputs.trigOpen).fill(0);
    changed.params.model=1;
    for (let block=0; block<1000; block++) {
        reference.process(); changed.process();
        if (block % 100 === 0) expect(changed.outputs.out).toEqual(reference.outputs.out);
    }
    expect(changed.outputs.out.every(v=>v === 0)).toBe(true);
    for (const d of [reference,changed]) {
        (d.inputs.trigger ?? d.inputs.trigOpen)[0]=10;
        d.process();
    }
    expect(changed.outputs.out).not.toEqual(reference.outputs.out);
});
