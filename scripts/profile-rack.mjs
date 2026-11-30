import {readFile} from 'node:fs/promises';
import {cpus} from 'node:os';
import {parseArgs} from 'node:util';
import {normalizePatch} from '../src/js/app/patch-format.js';
import {loadCorePlugin, pluginRegistry} from '../src/js/rack/registry.js';
import {FACTORY_PATCHES} from '../src/js/config/factory-patches.js';

const {values, positionals} = parseArgs({allowPositionals: true, options: {
    'sample-rate': {type: 'string', default: '48000'},
    'block-size': {type: 'string', default: '128'},
    blocks: {type: 'string', default: '2000'},
    modules: {type: 'boolean', default: false}
}});
const [fixture] = positionals;
if (positionals.length !== 1) throw new Error('Supply a saved patch JSON path or the name of a factory patch.');
const rate = Number(values['sample-rate']), size = Number(values['block-size']), blocks = Number(values.blocks);
if (![rate, size, blocks].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Sample rate, block size and block count must be positive integers.');

await loadCorePlugin();
const raw = Object.hasOwn(FACTORY_PATCHES, fixture) ? FACTORY_PATCHES[fixture] : JSON.parse(await readFile(fixture, 'utf8'));
const patch = normalizePatch(raw.state ?? raw, {registry: pluginRegistry});
globalThis.sampleRate = rate;
globalThis.currentTime = 0;
let Processor, profile, pendingTelemetryAck;
globalThis.AudioWorkletProcessor = class {
    port = {postMessage(message) {
        if (message.type === 'telemetry') {
            structuredClone(message);
            pendingTelemetryAck = message.token;
        }
        if (message.type === 'profiling-report') profile = message.report;
        if (message.type === 'module-error' || message.type === 'host-error') throw new Error(message.message || message.error);
    }};
};
globalThis.registerProcessor = (_, implementation) => { Processor = implementation; };
await import('../src/js/audio/worklet/processor.js');
const processor = new Processor({processorOptions: {acknowledgeTelemetry: true}});
const modules = patch.modules.filter(m => pluginRegistry.get(m.type).role !== 'spacer').map((m, rackOrder) => ({
    ...m, rackOrder, order: pluginRegistry.getModuleOrder(m.type),
    pluginId: pluginRegistry.getPluginForModule(m.type), params: patch.params[m.id]
}));
processor.activateTopology({revision: 1, modules, cables: patch.cables, plugins: patch.plugins}, {replace: true});
const output = [[new Float32Array(size), new Float32Array(size)]];
function render() {
    if (pendingTelemetryAck != null) {
        processor.handleMessage({type: 'telemetry-ack', token: pendingTelemetryAck});
        pendingTelemetryAck = null;
    }
    processor.process([], output);
    globalThis.currentTime += size / rate;
}
for (let i = 0; i < 300; i++) render();
if (values.modules) processor.handleMessage({type: 'profiling', enabled: true, reset: true});
const durations = new Float64Array(blocks);
for (let i = 0; i < blocks; i++) {
    const start = performance.now();
    render();
    durations[i] = performance.now() - start;
}
durations.sort();
const deadlineMs = 1000 * size / rate;
if (values.modules) processor.handleMessage({type: 'profiling-report', requestId: 1});
console.log(JSON.stringify({fixture, cpu: cpus()[0]?.model, node: process.version, sampleRate: rate,
    blockSize: size, blocks, deadlineMs, meanMs: durations.reduce((a, b) => a + b, 0) / blocks,
    p50Ms: durations[Math.floor(blocks * .50)], p95Ms: durations[Math.floor(blocks * .95)],
    p99Ms: durations[Math.floor(blocks * .99)], overDeadline: durations.filter(t => t > deadlineMs).length,
    ...(profile && {perInstance: profile.modules})
}, null, 2));
