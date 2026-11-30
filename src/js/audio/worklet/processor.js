// Keep this revision aligned with worklet-engine.js and core-plugin.js.
import './core-plugin.js?core=20261130-2-b5e62045';
import { compileGraph } from '../graph.js';
import { applyControlEdit, assertModuleParam, getModulePort, getModulePorts } from '../../rack/module-contract.js';
import { getNestedValue, setNestedValue } from '../../utils/nested-access.js';
import { getWorkletModule, getWorkletPlugin } from './plugin-registry.js';

export function createMidiService() {
    const pendingNotes = [];
    const pendingClocks = [];
    let blockNotes = [];
    let blockClocks = [];
    let arrivalOrder = 0;
    const cc = new Map();
    const bends = new Map();
    const modWheel = new Map();
    return {
        push(data, audioTime = 0) {
            const [status, data1 = 0, data2 = 0] = data;
            const type = status & 0xf0;
            const channel = status & 0x0f;
            const eventTime = Number.isFinite(audioTime) ? audioTime : 0;
            const timed = event => ({ ...event, audioTime: eventTime, arrivalOrder: arrivalOrder++ });
            if (type === 0x80 || (type === 0x90 && data2 === 0)) {
                pendingNotes.push(timed({ type: 'noteOff', channel, note: data1, velocity: 0 }));
            } else if (type === 0x90) {
                pendingNotes.push(timed({ type: 'noteOn', channel, note: data1, velocity: data2 }));
            }
            else if (type === 0xb0) {
                cc.set(`${channel}:${data1}`, data2);
                if (data1 === 1) modWheel.set(channel, data2);
            } else if (type === 0xe0) bends.set(channel, ((data2 << 7) | data1) - 8192);
            else if (status === 0xf8) pendingClocks.push(timed({ type: 'clock' }));
            else if (status === 0xfa) pendingClocks.push(timed({ type: 'start' }));
            else if (status === 0xfb) pendingClocks.push(timed({ type: 'continue' }));
            else if (status === 0xfc) pendingClocks.push(timed({ type: 'stop' }));
        },
        beginBlock(blockStart, sampleRate, blockSize) {
            const blockEnd = blockStart + blockSize / sampleRate;
            const collect = pending => {
                const due = [];
                for (let index = pending.length - 1; index >= 0; index -= 1) {
                    if (pending[index].audioTime < blockEnd) due.push(...pending.splice(index, 1));
                }
                return due
                    .sort((a, b) => a.audioTime - b.audioTime || a.arrivalOrder - b.arrivalOrder)
                    .map(({ arrivalOrder: _order, ...event }) => ({
                        ...event,
                        sampleOffset: Math.max(0, Math.min(
                            blockSize - 1,
                            Math.round((event.audioTime - blockStart) * sampleRate)
                        ))
                    }));
            };
            blockNotes = collect(pendingNotes);
            blockClocks = collect(pendingClocks);
        },
        getNoteEvents(channel = null) {
            return channel === null ? blockNotes : blockNotes.filter(event => event.channel === channel);
        },
        getClockEvents() {
            return blockClocks;
        },
        endBlock() {
            blockNotes = [];
            blockClocks = [];
        },
        getCCValue(channel, number) {
            return cc.get(`${channel}:${number}`) || 0;
        },
        getPitchBend(channel) {
            return bends.get(channel) || 0;
        },
        getModWheel(channel) {
            return modWheel.get(channel) || 0;
        }
    };
}

// Persisted parameters are normally plain patch data. Keep an independent snapshot
// so a plugin that edits an existing array or nested object is still observable.
const alwaysSendParam = Symbol('unsnapshotted parameter');
function isPlainParam(value) {
    const prototype = Object.getPrototypeOf(value);
    return Array.isArray(value) || prototype === Object.prototype || prototype === null;
}

function snapshotParam(value, depth = 0, visited) {
    if (value === null || typeof value !== 'object') return value;
    // Exotic structured-clone values and deeply nested or cyclic plugin data
    // retain their full delivery semantics. Never recurse without a bound here.
    if (depth === 32 || !isPlainParam(value)) return alwaysSendParam;
    const seen = visited || new WeakSet();
    if (seen.has(value)) return alwaysSendParam;
    seen.add(value);
    const keys = Object.keys(value);
    const children = new Array(keys.length);
    for (let i = 0; i < keys.length; i++) {
        children[i] = snapshotParam(value[keys[i]], depth + 1, seen);
        if (children[i] === alwaysSendParam) return alwaysSendParam;
    }
    return {keys, children, arrayLength: Array.isArray(value) ? value.length : -1};
}

function sameParam(value, previous) {
    if (value === null || typeof value !== 'object') return Object.is(previous, value);
    if (!previous || typeof previous !== 'object' || !isPlainParam(value)) return false;
    if (previous.arrayLength !== (Array.isArray(value) ? value.length : -1)) return false;
    let count = 0;
    for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        if (key !== previous.keys[count] || !sameParam(value[key], previous.children[count])) return false;
        count++;
    }
    return count === previous.keys.length;
}

function changedParams(instance, paths, previous) {
    const changes = Object.create(null);
    function consider(path, value) {
        if (previous.has(path) && sameParam(value, previous.get(path))) return;
        changes[path] = value;
        previous.set(path, snapshotParam(value));
    }
    if (paths === undefined) {
        for (const key in instance.params) {
            if (Object.hasOwn(instance.params, key)) consider(key, instance.params[key]);
        }
    } else {
        for (const path of paths) consider(path, getNestedValue(instance.params, path));
    }
    return changes;
}

function collectUiState(instance, definition, previousParams) {
    const fields = {};
    const fieldNames = definition.telemetry?.fields || [];
    fieldNames.forEach(name => {
        if (instance[name] !== undefined) fields[name] = instance[name];
    });
    const methods = {};
    const methodNames = definition.telemetry?.methods || [];
    methodNames.forEach(name => {
        if (typeof instance[name] === 'function') {
            try {
                methods[name] = instance[name]();
            } catch {
                // UI telemetry must never interrupt audio processing.
            }
        }
    });
    const paths = definition.telemetry?.params;
    const params = previousParams ? changedParams(instance, paths, previousParams)
        : paths === undefined ? { ...instance.params }
        : Object.fromEntries(paths.map(path => [path, getNestedValue(instance.params, path)]));
    return { params, leds: { ...instance.leds }, fields, methods };
}

function collectTransferables(value, transferables = new Set()) {
    if (value instanceof ArrayBuffer) transferables.add(value);
    else if (ArrayBuffer.isView(value)) transferables.add(value.buffer);
    else if (Array.isArray(value)) value.forEach(item => collectTransferables(item, transferables));
    else if (value && typeof value === 'object') {
        Object.values(value).forEach(item => collectTransferables(item, transferables));
    }
    return [...transferables];
}

const MAX_PROFILE_SAMPLES = 4096;
const MAX_CAPTURE_SAMPLE_RATE = 192000;
const MAX_CAPTURE_SECONDS = 10;

function profileNow() {
    return globalThis.performance?.now?.() ?? Date.now();
}

function createTimings() {
    return { values: [], next: 0 };
}

function recordTiming(samples, value) {
    samples.values[samples.next] = value;
    samples.next = (samples.next + 1) % MAX_PROFILE_SAMPLES;
}

function timingSummary(samples, deadlineMs) {
    if (!samples.values.length) return { samples: 0, meanMs: 0, p50: 0, p95: 0, p99: 0, p99Utilization: 0 };
    const sorted = [...samples.values].sort((a, b) => a - b);
    const percentile = fraction => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
    const p99 = percentile(0.99);
    return {
        samples: sorted.length,
        meanMs: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
        p99,
        p99Utilization: deadlineMs > 0 ? p99 / deadlineMs : 0
    };
}

function setWorkletParam(module, param, value) {
    const params = module.instance.params;
    const action = module.def.ui.actions?.find(control => control.param === param);
    if (action && !action.editState && (action.mode === 'trigger' || action.mode === 'momentary')) {
        // A fast release or a second click can arrive before the next render
        // quantum. Binary edges alternate, so a count preserves every edge.
        const pending = module.actionEdges.get(param);
        if (pending) {
            if (pending.last !== value) {
                pending.last = value;
                pending.count++;
            }
        } else if (getNestedValue(params, param) !== value) {
            module.actionEdges.set(param, { next: value, last: value, count: 1 });
        }
    }
    applyControlEdit(module.def, params, param, value);
    setNestedValue(params, param, value);
}

class EurorackProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.blockSize = 128;
        this.modules = {};
        this.graph = compileGraph({ modules: {}, cables: [], blockSize: this.blockSize });
        this.lastTopology = null;
        this.disabled = new Set();
        this.midi = createMidiService();
        this.telemetryFrames = 0;
        this.lastParamSnapshots = new Map();
        this.acknowledgeTelemetry = options?.processorOptions?.acknowledgeTelemetry === true;
        this.telemetryToken = 0;
        this.pendingTelemetry = null;
        this.paramSerial = 0;
        this.lastHistorySnapshots = new Map();
        this.profiling = { enabled: false, blocks: createTimings(), modules: new Map() };
        this.renderBlocks = 0;
        this.sampledRenderMs = 0;
        this.sampledFrames = 0;
        this.outputCapture = null;
        this.port.onmessage = event => this.handleMessage(event.data);
    }

    createModule(specification) {
        const registered = getWorkletModule(specification.type);
        if (!registered) throw new Error(`Worklet module type "${specification.type}" is not registered`);
        if (registered.plugin.id !== specification.pluginId) {
            throw new Error(`Worklet module "${specification.type}" belongs to plugin "${registered.plugin.id}", not "${specification.pluginId}"`);
        }
        const definition = registered.definition;
        const params = Object.entries(specification.params || {});
        for (const [param, value] of params) assertModuleParam(definition, param, value);
        const instance = definition.createDSP({
            sampleRate,
            bufferSize: this.blockSize,
            blockSize: this.blockSize,
            services: { midiManager: this.midi },
            audioCtx: null
        });
        for (const [param, value] of params) setNestedValue(instance.params, param, value);
        if (specification.runtimeState && definition.restoreRuntimeState) {
            definition.restoreRuntimeState(instance, specification.runtimeState);
        }
        return {
            instance,
            actionEdges: new Map(),
            type: specification.type,
            pluginId: specification.pluginId,
            def: definition,
            order: specification.order,
            rackOrder: specification.rackOrder
        };
    }

    activateTopology(topology, { replace = false } = {}) {
        this.cancelOutputCapture('rack-changed', 'The rack changed during audio capture.');
        Object.entries(topology.plugins || {}).forEach(([pluginId, patchVersion]) => {
            const plugin = getWorkletPlugin(pluginId);
            if (!plugin) throw new Error(`Worklet plugin "${pluginId}" is not registered`);
            if (plugin.patchVersion !== patchVersion) {
                throw new Error(`Worklet plugin "${pluginId}" patch contract is ${plugin.patchVersion}; expected ${patchVersion}`);
            }
        });
        const nextModules = {};
        const createdModules = [];
        let nextGraph;
        try {
            topology.modules.forEach(specification => {
                const existing = !replace &&
                    this.modules[specification.id]?.type === specification.type &&
                    this.modules[specification.id]?.pluginId === specification.pluginId
                    ? this.modules[specification.id]
                    : null;
                const module = existing
                    ? { ...existing, order: specification.order, rackOrder: specification.rackOrder }
                    : this.createModule(specification);
                if (existing) {
                    for (const [param, value] of Object.entries(specification.params || {})) {
                        assertModuleParam(module.def, param, value);
                    }
                }
                if (!existing) createdModules.push(module);
                nextModules[specification.id] = module;
            });
            nextGraph = compileGraph({
                modules: nextModules, cables: topology.cables, blockSize: this.blockSize,
                previousGraph: replace ? undefined : this.graph
            });
        } catch (error) {
            createdModules.forEach(module => module.instance.dispose?.());
            throw error;
        }
        topology.modules.forEach(specification => {
            const module = nextModules[specification.id];
            const retained = module.instance === this.modules[specification.id]?.instance;
            Object.entries(specification.params || {}).forEach(([param, value]) => {
                // These paths can change on the audio thread between telemetry ticks.
                // Retained instances already received live panel edits via setWorkletParam.
                if (!retained || !module.def.telemetry?.params?.includes(param)) setNestedValue(module.instance.params, param, value);
            });
        });
        const nextInputs = new Set(topology.cables.map(cable => `${cable.toModule}\u0000${cable.toPort}`));
        const previousInputs = new Set((this.lastTopology?.cables || [])
            .map(cable => `${cable.toModule}\u0000${cable.toPort}`));
        topology.cables.forEach(cable => {
            const inputKey = `${cable.toModule}\u0000${cable.toPort}`;
            const previousModule = this.modules[cable.toModule];
            const nextModule = nextModules[cable.toModule];
            const retainedInstance = previousModule?.instance === nextModule?.instance;
            if (!retainedInstance || !previousInputs.has(inputKey)) {
                nextModule?.instance.onInputConnected?.(cable.toPort);
            }
        });
        (this.lastTopology?.cables || []).forEach(cable => {
            if (nextInputs.has(`${cable.toModule}\u0000${cable.toPort}`)) return;
            const module = nextModules[cable.toModule];
            if (!module || module.instance !== this.modules[cable.toModule].instance) return;
            const port = getModulePort(module.def, 'input', cable.toPort);
            const input = getNestedValue(module.instance.inputs, cable.toPort);
            input.fill(port.voltage.normal);
            module.instance.onInputDisconnected?.(cable.toPort);
        });
        Object.entries(this.modules).forEach(([id, module]) => {
            if (nextModules[id]?.instance === module.instance) return;
            module.instance.dispose?.();
            this.postModuleEvents(id, module);
        });
        this.modules = nextModules;
        this.graph = nextGraph;
        this.lastTopology = topology;
        this.renderBlocks = 0;
        this.sampledFrames = 0;
        this.sampledRenderMs = 0;
        this.lastParamSnapshots.clear();
        if (replace) this.lastHistorySnapshots.clear();
        for (const id of [...this.lastHistorySnapshots.keys()]) {
            if (!nextModules[id]) this.lastHistorySnapshots.delete(id);
        }
        for (const id of [...this.disabled]) if (!nextModules[id]) this.disabled.delete(id);
        this.port.postMessage({ type: 'topology-active', revision: topology.revision });
    }

    validateControl(update) {
        if (update.type === 'midi') {
            if (!Array.isArray(update.data)) throw new Error('Missing MIDI data');
            return;
        }
        if (update.type !== 'param') throw new Error('Unsupported control message');
        const module = this.modules[update.moduleId];
        if (!module) throw new Error(`Module instance "${update.moduleId}" not found`);
        assertModuleParam(module.def, update.param, update.value);
    }

    applyControl(update) {
        if (update.type === 'midi') this.midi.push(update.data, update.audioTime);
        else {
            setWorkletParam(this.modules[update.moduleId], update.param, update.value);
            if (update.serial !== undefined) this.paramSerial = update.serial;
        }
    }

    handleMessage(message) {
        try {
            if (message.type === 'topology') this.activateTopology(message.topology, { replace: message.replace });
            else if (message.type === 'telemetry-ack' && message.token === this.pendingTelemetry && message.token != null) {
                this.pendingTelemetry = null;
                if (message.resyncParams) this.lastParamSnapshots.clear();
            }
            else if (message.type === 'capture-output') this.beginOutputCapture(message);
            else if (message.type === 'module-command') {
                const module = this.modules[message.moduleId];
                if (message.revision !== this.lastTopology?.revision || module?.type !== message.moduleType ||
                    typeof module?.def.applyRuntimeCommand !== 'function') {
                    throw new Error('The runtime command targets an unavailable module instance.');
                }
                module.def.applyRuntimeCommand(module.instance, message.command);
                this.port.postMessage({ type: 'module-command-result', requestId: message.requestId });
            }
            else if (message.type === 'cancel-output-capture') {
                if (this.outputCapture?.requestId === message.requestId) this.outputCapture = null;
            }
            else if (message.type === 'controls-batch') {
                for (const update of message.updates) this.validateControl(update);
                for (const update of message.updates) this.applyControl(update);
            } else if (message.type === 'param' || message.type === 'midi') {
                this.validateControl(message);
                this.applyControl(message);
            }
            else if (message.type === 'retry') this.disabled.delete(message.moduleId);
            else if (message.type === 'profiling') {
                this.profiling.enabled = Boolean(message.enabled);
                if (message.reset) {
                    this.profiling.blocks = createTimings();
                    this.profiling.modules.clear();
                }
            } else if (message.type === 'profiling-report') {
                const deadlineMs = this.blockSize / sampleRate * 1000;
                const modules = Object.fromEntries([...this.profiling.modules].map(([id, samples]) => [
                    id, timingSummary(samples, deadlineMs)
                ]));
                this.port.postMessage({
                    type: 'profiling-report',
                    requestId: message.requestId,
                    report: {
                        deadlineMs,
                        blocks: timingSummary(this.profiling.blocks, deadlineMs),
                        modules
                    }
                });
            }
            else if (message.type === 'capture-runtime') {
                const states = {};
                const updates = {};
                Object.entries(this.modules).forEach(([id, module]) => {
                    if (module.def.captureRuntimeState) {
                        states[id] = module.def.captureRuntimeState(module.instance);
                    }
                    if (module.def.telemetry?.params?.length) {
                        updates[id] = { params: Object.fromEntries(module.def.telemetry.params.map(path =>
                            [path, getNestedValue(module.instance.params, path)])) };
                    }
                });
                if (Object.keys(updates).length) this.postTelemetry(updates);
                this.port.postMessage({ type: 'runtime-state', requestId: message.requestId, states });
            }
        } catch (error) {
            if (message.type === 'module-command') {
                this.port.postMessage({ type: 'module-command-result', requestId: message.requestId, error: error.message });
            } else {
                this.port.postMessage({ type: 'host-error', message: error.message, revision: message.topology?.revision });
            }
        }
    }

    beginOutputCapture({requestId, revision, frames, left, right}) {
        const fail = (code, message) => this.port.postMessage({type: 'output-capture-error', requestId, code, message});
        if (this.outputCapture) { fail('busy', 'An audio capture is already running.'); return; }
        if (!this.lastTopology || revision !== this.lastTopology.revision) {
            fail('rack-changed', 'The rack changed before audio capture.'); return;
        }
        const validBuffer = buffer => buffer instanceof Float32Array && buffer.buffer instanceof ArrayBuffer &&
            buffer.length === frames && buffer.byteOffset === 0 && buffer.buffer.byteLength === frames * Float32Array.BYTES_PER_ELEMENT;
        if (!Number.isSafeInteger(requestId) || requestId < 1 || !Number.isFinite(sampleRate) || sampleRate <= 0 ||
            sampleRate > MAX_CAPTURE_SAMPLE_RATE || !Number.isSafeInteger(frames) || frames < 1 ||
            frames > Math.floor(sampleRate * MAX_CAPTURE_SECONDS) || !validBuffer(left) || !validBuffer(right) ||
            left.buffer === right.buffer) {
            fail('invalid-input', 'Audio capture requires bounded, separate stereo buffers.'); return;
        }
        // The main thread allocated these buffers and transferred ownership here.
        // Prepare the reply and transfer list now; the render callback only copies samples.
        this.outputCapture = {requestId, frames, left, right, written: 0,
            reply: {type: 'output-capture', requestId, revision, sampleRate, frames, left, right, startTimeSeconds: null},
            transfer: [left.buffer, right.buffer]};
    }

    cancelOutputCapture(code, message) {
        const capture = this.outputCapture;
        if (!capture) return;
        this.outputCapture = null;
        this.port.postMessage({type: 'output-capture-error', requestId: capture.requestId, code, message});
    }

    captureOutputBlock(left, right) {
        const capture = this.outputCapture;
        if (!capture) return;
        if (capture.written === 0) capture.reply.startTimeSeconds = currentTime;
        const count = Math.min(left.length, capture.frames - capture.written);
        for (let index = 0; index < count; index++) {
            capture.left[capture.written + index] = left[index];
            capture.right[capture.written + index] = right[index];
        }
        capture.written += count;
        if (capture.written === capture.frames) {
            this.outputCapture = null;
            // Never detach the browser's output buffers. A failed capture reply must not interrupt sound.
            try { this.port.postMessage(capture.reply, capture.transfer); } catch {}
        }
    }

    postModuleEvents(id, module) {
        for (const event of module.instance.drainEvents?.() || []) {
            this.port.postMessage({ type: 'module-event', moduleId: id, event }, collectTransferables(event));
        }
    }

    process(_inputs, outputs) {
        const measureLoad = this.lastTopology !== null && (++this.renderBlocks & 15) === 0;
        const blockStarted = (this.profiling.enabled || measureLoad) ? profileNow() : 0;
        const output = outputs[0];
        const left = output?.[0];
        const right = output?.[1] || left;
        if (!left) return true;
        if (left.length !== this.blockSize && this.lastTopology) {
            this.blockSize = left.length;
            const modules = this.lastTopology.modules.map(spec => {
                const module = this.modules[spec.id];
                if (!module.def.applyRuntimeCommand) return spec;
                return { ...spec, params: module.instance.params, runtimeState: module.def.captureRuntimeState(module.instance) };
            });
            this.activateTopology({ ...this.lastTopology, modules }, { replace: true });
        }
        left.fill(0);
        right.fill(0);
        this.midi.beginBlock(currentTime, sampleRate, this.blockSize);

        for (const id of this.graph.processOrder) {
            const module = this.modules[id];
            this.graph.route(id);
            if (module.def.role === 'audio-output') continue;
            if (this.disabled.has(id)) {
                getModulePorts(module.def, 'output').forEach(port => getNestedValue(module.instance.outputs, port.port).fill(0));
                continue;
            }
            try {
                const moduleStarted = this.profiling.enabled ? profileNow() : 0;
                if (module.actionEdges.size) {
                    for (const [param, edge] of module.actionEdges) {
                        setNestedValue(module.instance.params, param, edge.next);
                        if (--edge.count === 0) module.actionEdges.delete(param);
                        else edge.next = 1 - edge.next;
                    }
                }
                module.instance.process({ time: currentTime, sampleRate, blockSize: this.blockSize });
                if (this.profiling.enabled) {
                    if (!this.profiling.modules.has(id)) this.profiling.modules.set(id, createTimings());
                    recordTiming(this.profiling.modules.get(id), profileNow() - moduleStarted);
                }
                this.postModuleEvents(id, module);
            } catch (error) {
                this.disabled.add(id);
                getModulePorts(module.def, 'output').forEach(port => getNestedValue(module.instance.outputs, port.port).fill(0));
                this.port.postMessage({ type: 'module-error', moduleId: id, message: error.message });
            }
        }
        this.graph.commitFeedback();
        this.midi.endBlock();

        Object.values(this.modules).forEach(module => {
            if (module.def.role !== 'audio-output') return;
            const rawVolume = module.instance.params.volume;
            const volume = Number.isFinite(rawVolume)
                ? Math.max(0, Math.min(1, rawVolume))
                : 0.8;
            const sourceLeft = module.instance.inputs.L;
            const sourceRight = module.instance.inputs.R;
            let peakLeft = 0;
            let peakRight = 0;
            for (let index = 0; index < this.blockSize; index += 1) {
                const inputLeft = Number.isFinite(sourceLeft[index]) ? sourceLeft[index] : 0;
                const inputRight = Number.isFinite(sourceRight[index]) ? sourceRight[index] : 0;
                left[index] += inputLeft * volume / 5;
                right[index] += inputRight * volume / 5;
                peakLeft = Math.max(peakLeft, Math.abs(inputLeft));
                peakRight = Math.max(peakRight, Math.abs(inputRight));
            }
            module.instance.leds.L = Math.min(1, peakLeft / 5);
            module.instance.leds.R = Math.min(1, peakRight / 5);
        });
        for (let index = 0; index < this.blockSize; index += 1) {
            left[index] = Math.max(-1, Math.min(1, left[index]));
            right[index] = Math.max(-1, Math.min(1, right[index]));
        }
        this.captureOutputBlock(left, right);

        this.telemetryFrames += this.blockSize;
        if (this.telemetryFrames >= sampleRate / 30 && this.pendingTelemetry === null) {
            this.telemetryFrames = 0;
            const modules = {};
            Object.entries(this.modules).forEach(([id, module]) => {
                let previous = this.lastParamSnapshots.get(id);
                if (this.acknowledgeTelemetry && !previous) {
                    previous = new Map();
                    this.lastParamSnapshots.set(id, previous);
                }
                const state = collectUiState(module.instance, module.def, previous);
                const historyField = module.def.telemetry?.history?.field;
                const history = historyField ? module.instance[historyField] : null;
                if (Array.isArray(history)) {
                    const latest = history[history.length - 1];
                    if (latest && this.lastHistorySnapshots.get(id) !== latest) {
                        state.history = {
                            field: historyField,
                            append: latest,
                            limit: Math.min(history.length, module.def.telemetry.history.maxEntries)
                        };
                        this.lastHistorySnapshots.set(id, latest);
                    } else if (history.length === 0 && this.lastHistorySnapshots.has(id)) {
                        state.history = { field: historyField, reset: true };
                        this.lastHistorySnapshots.delete(id);
                    }
                }
                modules[id] = state;
            });
            // A blocked UI needs the next current snapshot, not a queue of old meter readings.
            this.pendingTelemetry = this.acknowledgeTelemetry ? ++this.telemetryToken : null;
            this.postTelemetry(modules, this.pendingTelemetry);
        }
        if (this.profiling.enabled || measureLoad) {
            const elapsed = Math.max(0, profileNow() - blockStarted);
            if (this.profiling.enabled) recordTiming(this.profiling.blocks, elapsed);
            if (measureLoad) {
                this.sampledRenderMs += elapsed;
                this.sampledFrames += this.blockSize;
                if (this.sampledFrames * 16 >= sampleRate) {
                    const percent = Math.round(this.sampledRenderMs * sampleRate / (10 * this.sampledFrames));
                    this.port.postMessage({ type: 'render-load', revision: this.lastTopology.revision, percent });
                    this.sampledRenderMs = this.sampledFrames = 0;
                }
            }
        }
        return true;
    }

    postTelemetry(modules, token = null) {
        this.port.postMessage({ type: 'telemetry', modules, revision: this.lastTopology?.revision, paramSerial: this.paramSerial, token });
    }
}

registerProcessor('eurorack-processor', EurorackProcessor);
