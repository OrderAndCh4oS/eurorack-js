// Run twice on one frozen public export with two checkouts. Each invocation loads one engine.
// node research/experiments/public-rack-comparison.mjs CHECKOUT PUBLIC_JSON CAPTURE_DIR baseline|compare [SECONDS]
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout, source, destination, operation, seconds = '8'] = process.argv.slice(2);
const duration = Number(seconds);
assert.ok(Number.isInteger(duration) && duration >= 1 && duration <= 180, 'Choose 1–180 seconds.');
assert.ok(checkout && source && destination && ['baseline', 'compare'].includes(operation),
    'Provide a checkout, an exported array of public {id,name,state} records, a capture directory and baseline or compare.');
const load = file => import(pathToFileURL(resolve(checkout, file)).href);
const { createSeededRandom } = await load('scripts/lib/dsp-audit.js');
const { CORE_MODULE_DEFINITIONS } = await load('src/js/rack/core-definitions.js');
const { normalizePatch } = await load('src/js/app/patch-format.js');
const { pluginRegistry, loadCorePlugin } = await load('src/js/rack/registry.js');
await loadCorePlugin();

let Processor;
globalThis.AudioWorkletProcessor = class {
    port = { postMessage(event) { if (event.type === 'module-error') throw Error(event.message); } };
};
globalThis.registerProcessor = (_name, type) => { Processor = type; };
globalThis.sampleRate = 48000;
globalThis.currentTime = 0;
await load('src/js/audio/worklet/processor.js');
const ordering = new Map(CORE_MODULE_DEFINITIONS.map(({id}, i) => [id, i]));
const frames = duration * sampleRate, block = 128;

function render(state) {
    Math.random = createSeededRandom(124781);
    normalizePatch(state, {registry: pluginRegistry});
    const engine = new Processor();
    const modules = state.modules.map((module, rackOrder) => ({
        ...module, rackOrder, pluginId: 'core', params: state.params[module.id] ?? {}, order: ordering.get(module.type)
    }));
    engine.activateTopology({revision: 1, plugins: state.plugins, modules, cables: state.cables}, {replace: true});
    const left = new Float32Array(block), right = new Float32Array(block), bus = [[left, right]];
    const capture = new Float32Array(2 * frames);
    for (let frame = 0; frame < frames; frame += block) {
        globalThis.currentTime = frame / sampleRate;
        engine.process([], bus);
        capture.set(left, frame);
        capture.set(right, frames + frame);
    }
    assert.equal(engine.disabled.size, 0);
    assert.ok(capture.every(Number.isFinite));
    return capture;
}

await mkdir(destination, {recursive: true});
const report = [];
for (const {id, name, state} of JSON.parse(await readFile(source, 'utf8'))) {
    assert.match(id, /^[\w-]+$/);
    const capture = render(state), file = join(destination, id + '.f32');
    if (operation === 'baseline') {
        await writeFile(file, Buffer.from(capture.buffer));
        continue;
    }
    const data = await readFile(file);
    assert.equal(data.byteLength, capture.byteLength);
    const old = new Float32Array(data.buffer, data.byteOffset, capture.length);
    let before = 0, after = 0, difference = 0, peak = 0;
    for (let i = 0; i < old.length; i++) {
        before += old[i] ** 2;
        after += capture[i] ** 2;
        difference += (capture[i] - old[i]) ** 2;
        peak = Math.max(peak, Math.abs(capture[i]));
    }
    report.push({id, name, beforeRms: Math.sqrt(before / old.length), afterRms: Math.sqrt(after / old.length),
        deltaDb: before && after ? 10 * Math.log10(after / before) : null, differenceRms: Math.sqrt(difference / old.length), peak});
}
if (operation === 'compare') console.log(JSON.stringify(report, null, 2));
