// Node 22. Supply a reference checkout's src/js directory to compare rendered samples.
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const blockSize = 128;
const current = new URL('../../src/js/', import.meta.url);
const reference = process.argv[2] && pathToFileURL(resolve(process.argv[2]) + sep);

function renderHash(definition, sampleRate, mode) {
    const voice = definition.createDSP({ sampleRate, bufferSize: blockSize });
    const hat = definition.id === 'hat';
    if ('model' in voice.params) voice.params.model = mode;
    if ('mode' in voice.params) voice.params.mode = mode;
    const clock = voice.inputs.trig ?? voice.inputs.trigOpen;
    const second = voice.inputs.rimTrig ?? voice.inputs.trigClosed;
    const cv = Object.entries(voice.inputs).filter(([name]) => name.endsWith('CV') || name === 'vOct');
    const events = [5, Math.round(sampleRate * 0.013), 5 * sampleRate + 103, 10 * sampleRate + 37, 12 * sampleRate + 79];
    const hash = createHash('sha256');
    for (let start = 0; start < 15 * sampleRate; start += blockSize) {
        const block = start / blockSize;
        if (block % 187 === 0) {
            const knob = definition.ui.knobs[block / 187 % definition.ui.knobs.length];
            voice.params[knob.param] = block % 374 === 0 ? 0.18 : 0.91;
        }
        for (let i = 0; i < blockSize; i++) {
            const frame = start + i;
            clock[i] = events.some((t, k) => frame >= t && frame < t + (k === 3 ? 89 : 6)) ? 10 : 0;
            if (second) second[i] = frame === events[1] + 51 || frame === events[3] ? 10 : 0;
            voice.inputs.vel[i] = frame >= 5 * sampleRate && frame < 6 * sampleRate ? 0 : frame > 9 * sampleRate ? 3.7 : 10;
            const voltage = 3 * Math.sin(frame * 0.17);
            for (const [, input] of cv) input[i] = voltage;
        }
        if (hat && block === 1200) voice.params.model = 1 - mode;
        voice.process();
        for (const buffer of Object.values(voice.outputs)) hash.update(Buffer.from(buffer.buffer));
    }
    return hash.digest('hex');
}

function profiler(definition, state, mode) {
    const voice = definition.createDSP({ sampleRate: 48000, bufferSize: blockSize });
    if ('model' in voice.params) voice.params.model = mode;
    if ('mode' in voice.params) voice.params.mode = mode;
    const trigger = voice.inputs.trig ?? voice.inputs.trigClosed;
    if (state === 'released') {
        trigger[5] = 10;
        voice.process();
        trigger[5] = 0;
        for (let i = 0; i < 3000; i++) voice.process();
    }

    let block = 0;
    function run(count) {
        const start = performance.now();
        for (let i = 0; i < count; i++, block++) {
            if (state === 'active') trigger[1] = block % 24 === 0 ? 10 : 0;
            voice.process();
        }
        return 1000 * (performance.now() - start) / count;
    }
    run(512);
    return run;
}

for (const [id, mode] of [['bd9', 0], ['snare-pro', 0], ['clap', 0], ['clap', 1], ['clap', 2], ['hat', 0], ['hat', 1]]) {
    const path = 'modules/' + id + '/index.js';
    const { default: module } = await import(new URL(path, current));
    const baseline = reference && (await import(new URL(path, reference))).default;
    if (baseline) {
        for (const rate of [44100, 48000, 96000]) {
            if (renderHash(module, rate, mode) !== renderHash(baseline, rate, mode)) {
                throw new Error(id + ' mode ' + mode + ' changed the reference Float32 render at ' + rate + ' Hz');
            }
        }
    }
    const result = [];
    for (const state of ['idle', 'active', 'released']) {
        const runs = [profiler(module, state, mode)];
        if (baseline) runs.push(profiler(baseline, state, mode));
        const times = runs.map(() => []);
        for (let round = 0; round < 9; round++) {
            // Alternate measurement order to share short-lived CPU load between revisions.
            for (let j = 0; j < runs.length; j++) {
                const index = (j + round) % runs.length;
                times[index].push(runs[index](512));
            }
        }
        const medians = times.map(values => Number(values.sort((a, b) => a - b)[4].toFixed(2)));
        result.push({ state, currentUs: medians[0], referenceUs: medians[1] });
    }
    console.log(JSON.stringify({ id, mode, blockSize, sampleRate: 48000, renderMatchesReference: baseline ? true : undefined, result }));
}
