// node research/experiments/drum-model-audition.mjs DIRECTORY [PATCH_JSON [CATALOGUE_NAME]]
// Default stimulus is the factory Gate Seq phrase with independent accents.
// A saved v3 patch, or a named entry from the public research snapshot, replays its own wiring.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { encodeWav } from '../../src/js/audio/wav-encoder.js';
import { CORE_MODULE_DEFINITIONS } from '../../src/js/rack/core-definitions.js';
import { createSeededRandom } from '../../scripts/lib/dsp-audit.js';
import factory from '../../src/js/config/patches/test-gate-seq.js';

const [directory, file, name] = process.argv.slice(2);
if (!directory) throw new Error('Supply a directory for the comparison WAVs.');
const data = file ? JSON.parse(await readFile(file, 'utf8')) : factory;
const selected = Array.isArray(data) ? data.find(patch => patch.name === name) : data;
if (!selected) throw new Error('Choose an existing patch by its catalogue name.');
const state = selected.state ?? selected;
const rate = 48000, frames = 8 * rate;
const voices = state.modules.filter(m => ['kick', 'snare', 'hat'].includes(m.type));
if (!voices.length) throw new Error('Choose a patch containing Kick, Snare or Hat.');

let Processor;
globalThis.sampleRate = rate;
globalThis.currentTime = 0;
globalThis.AudioWorkletProcessor = class {
    port = {postMessage(message) { if (message.type === 'module-error') throw Error(message.message); }};
};
globalThis.registerProcessor = (_, implementation) => { Processor = implementation; };
await import('../../src/js/audio/worklet/processor.js');

function render(model) {
    Math.random = createSeededRandom(124781);
    const processor = new Processor();
    const modules = state.modules.map((item, i) => ({
        ...item, rackOrder: i, order: CORE_MODULE_DEFINITIONS.findIndex(def => def.id === item.type),
        pluginId: 'core', params: {...state.params?.[item.id], ...(voices.includes(item) ? {model} : {})}
    }));
    processor.activateTopology({revision: 1, plugins: state.plugins, modules, cables: state.cables}, {replace:true});
    const tracks = Object.fromEntries(voices.map(({id}) => [id, [new Float32Array(frames)]]));
    const mix = [new Float32Array(frames), new Float32Array(frames)];
    const stereo = [new Float32Array(128), new Float32Array(128)];
    for (let i = 0; i < frames; i += 128) {
        globalThis.currentTime = i / rate;
        processor.process([], [stereo]);
        for (const {id} of voices) tracks[id][0].set(processor.modules[id].instance.outputs.out, i);
        for (let ch = 0; ch < 2; ch++) {
            for (let j = 0; j < 128; j++) mix[ch][i+j] = 5 * stereo[ch][j];
        }
    }
    return {tracks, mix};
}

function measure(channels) {
    let squares = 0, peak = 0;
    for (const channel of channels) for (const sample of channel) {
        squares += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
    }
    return {rms: Math.sqrt(squares / (channels.length * frames)), peak};
}

const classic = render(0), modeled = render(1);
await mkdir(directory, {recursive: true});
async function writePair(filename, a, b) {
    const reference = measure(a), variant = measure(b);
    if (reference.rms === 0 || variant.rms === 0) return;
    const correction = reference.rms / variant.rms;
    const headroom = Math.min(1, 4.5 / Math.max(reference.peak, variant.peak * correction));
    for (const [label, channels, gain] of [['classic', a, headroom], ['modeled', b, headroom * correction]]) {
        for (const channel of channels) for (let i = 0; i < frames; i++) channel[i] *= gain;
        const wav = encodeWav([channels[0]], [channels.at(-1)], rate);
        await writeFile(join(directory, filename + '-' + label + '.wav'), new Uint8Array(await wav.arrayBuffer()));
    }
    console.log(filename, JSON.stringify({reference, variant, modeledGainDb: 20 * Math.log10(correction), headroom}));
}
for (const [i, {id,type}] of voices.entries()) await writePair(type + '-' + (i+1), classic.tracks[id], modeled.tracks[id]);
await writePair('mix', classic.mix, modeled.mix);
