// node research/experiments/analog-filter-comparison.mjs DIRECTORY
// Capture one dry take, then run it through two legacy VCFs and each new stereo topology.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';
import analog from '../../src/js/modules/analog-vcf/index.js';
import legacy from '../../src/js/modules/vcf/index.js';
import vco from '../../src/js/modules/vco/index.js';
import ensemble from '../../src/js/modules/ensemble-vco/index.js';

const directory = process.argv[2];
if (!directory) throw new Error('Supply a directory for the comparison WAVs.');
await mkdir(directory, {recursive:true});
const sampleRate = 48000, bufferSize = 128, frames = 4 * sampleRate;
const options = {sampleRate, bufferSize};
const stereo = () => [new Float32Array(frames), new Float32Array(frames)];
const notes = [0, 0, 7, 3, 0, 12, 10, 3];

function dryTake(brass) {
    const audio = stereo(), cutoff = new Float32Array(frames);
    const bass = vco.createDSP(options);
    bass.params.coarse = Math.log(55 / 4.3) / Math.log(22000 / 4.3);
    const stacks = [0, 7].map(note => {
        const d = ensemble.createDSP(options);
        Object.assign(d.params, {wave: 1, pitch: note/12 - 1, oscillatorCount: 4, spread: 0, detune: .1, drift: .18});
        return d;
    });
    for (let offset = 0; offset < frames; offset += bufferSize) {
        for (let i = 0; i < bufferSize; i++) {
            const n = offset + i;
            const step = Math.floor(n / 6000) % 8;
            bass.inputs.vOct[i] = notes[step] / 12;
            cutoff[n] = brass ? 2.5 - 2.5 * Math.cos(2*Math.PI*n/frames)
                : (step % 4 === 0 ? 5 : 3.2) * Math.exp(-(n % 6000) / 1600);
        }
        if (brass) {
            for (const d of stacks) d.process();
            for (let i = 0; i < bufferSize; i++) {
                audio[0][offset+i] = .5 * (stacks[0].outputs.outA[i] + stacks[1].outputs.outA[i]);
                audio[1][offset+i] = .5 * (stacks[0].outputs.outB[i] + stacks[1].outputs.outB[i]);
            }
        } else {
            bass.process();
            for (const ch of audio) ch.set(bass.outputs.ramp, offset);
        }
    }
    return {audio, cutoff};
}

function filterTake({audio, cutoff}, mode) {
    const out = stereo();
    const settings = {cutoff: .40, resonance: .78};
    const prior = [legacy.createDSP(options), legacy.createDSP(options)];
    for (const d of prior) Object.assign(d.params, settings);
    const next = analog.createDSP(options);
    Object.assign(next.params, {...settings, cvAmt: .4, drive: .42, mode});
    next.onInputConnected('inR');
    for (let n = 0; n < frames; n += bufferSize) {
        const envelope = cutoff.subarray(n,n+bufferSize);
        for (let ch = 0; ch < 2; ch++) {
            const dry = audio[ch].subarray(n,n+bufferSize);
            if (mode === -1) {
                prior[ch].inputs.audio.set(dry);
                prior[ch].inputs.cutoffCV.set(envelope);
                prior[ch].process();
                out[ch].set(prior[ch].outputs.lpf,n);
            } else next.inputs[ch ? 'inR' : 'inL'].set(dry);
        }
        if (mode >= 0) {
            next.inputs.cutoffCV.set(envelope);
            next.process();
            out[0].set(next.outputs.outL,n);
            out[1].set(next.outputs.outR,n);
        }
    }
    return out;
}

function measure(channels) {
    let sum = 0, peak = 0;
    for (const ch of channels) for (const v of ch) { sum += v*v; peak = Math.max(peak,Math.abs(v)); }
    return {rms:Math.sqrt(sum/(2*frames)),peak};
}
for (const name of ['acid','brass']) {
    const take = dryTake(name === 'brass');
    const renders = [take.audio,...[-1,0,1,2].map(mode => filterTake(take,mode))];
    const stats = renders.map(measure);
    const target = stats[1].rms;
    const gains = stats.map(s => target/s.rms);
    const safety = Math.min(1,4.5/Math.max(...stats.map((s,i) => s.peak*gains[i])));
    for (const [i,version] of ['dry','legacy','diode','ladder','sem'].entries()) {
        const channels = renders[i];
        for (const ch of channels) for (let n = 0; n < frames; n++) ch[n] *= gains[i]*safety;
        const wav = encodeWav([channels[0]],[channels[1]],sampleRate);
        await writeFile(join(directory,name+'-'+version+'.wav'), new Uint8Array(await wav.arrayBuffer()));
        console.log(name,version,JSON.stringify({...stats[i],gainDb:20*Math.log10(gains[i]),safety}));
    }
}
