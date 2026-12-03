// Keep this revision aligned with worklet-engine.js and core-plugin.js.
import './core-plugin.js?core=20261202-1-dc16d64e';
import { compileGraph } from '../graph.js';
import {
    accumulateSocketBuffer,
    createSocketAccumulator,
    resetSocketAccumulator,
    snapshotSocketAccumulator
} from '../socket-probe.js';
import { applyControlEdit, assertModuleParam, getModulePort, getModulePorts } from '../../rack/module-contract.js';
import { getNestedValue, setNestedValue } from '../../utils/nested-access.js';
import { getWorkletModule, getWorkletPlugin } from './plugin-registry.js';
import { EMPTY_EVENTS, createMidiService } from './midi-service.js';
import {
    collectTelemetryModules,
    collectTransferables,
    createTimings,
    profileNow,
    recordTiming,
    timingSummary
} from './telemetry.js';

const MAX_CAPTURE_SAMPLE_RATE = 192000;
const MAX_CAPTURE_SECONDS = 10;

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

function collectOutputBuffers(definition, instance) {
    const buffers = [];
    for (const port of getModulePorts(definition, 'output')) {
        const buffer = getNestedValue(instance.outputs, port.port);
        if (buffer && typeof buffer.fill === 'function') buffers.push(buffer);
    }
    return buffers;
}

function zeroModuleOutputs(module) {
    const buffers = module.outputBuffers;
    for (let i = 0; i < buffers.length; i += 1) buffers[i].fill(0);
}

class EurorackProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        this.blockSize = 128;
        this.modules = {};
        this.moduleEntries = [];
        this.outputModules = [];
        this.graph = compileGraph({ modules: {}, cables: [], blockSize: this.blockSize });
        this.lastTopology = null;
        this.disabled = new Set();
        this.midi = createMidiService();
        this.processContext = { time: 0, sampleRate: 0, blockSize: this.blockSize };
        this.stopped = false;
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
        this.hoverProbe = null;
        this.hoverProbeAcc = createSocketAccumulator();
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
        const rawVol = instance.params?.volume;
        return {
            id: specification.id,
            instance,
            actionEdges: new Map(),
            outputBuffers: collectOutputBuffers(definition, instance),
            telemetryFields: definition.telemetry?.fields || EMPTY_EVENTS,
            telemetryMethods: definition.telemetry?.methods || EMPTY_EVENTS,
            telemetryParams: definition.telemetry?.params,
            historyField: definition.telemetry?.history?.field || null,
            historyMaxEntries: definition.telemetry?.history?.maxEntries || 0,
            lastVolume: Number.isFinite(rawVol) ? Math.max(0, Math.min(1, rawVol)) : 0.8,
            type: specification.type,
            pluginId: specification.pluginId,
            def: definition,
            order: specification.order,
            rackOrder: specification.rackOrder
        };
    }

    rebuildModuleCaches(modulesMap) {
        const entries = Object.entries(modulesMap);
        this.moduleEntries = entries;
        const outputs = [];
        for (let i = 0; i < entries.length; i += 1) {
            const module = entries[i][1];
            if (module.def.role === 'audio-output') outputs.push(module);
        }
        this.outputModules = outputs;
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
        const previousModules = this.modules;
        const previousTopology = this.lastTopology;
        const nextModules = {};
        const createdModules = [];
        let nextGraph;
        try {
            topology.modules.forEach(specification => {
                const existing = !replace &&
                    previousModules[specification.id]?.type === specification.type &&
                    previousModules[specification.id]?.pluginId === specification.pluginId
                    ? previousModules[specification.id]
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
            createdModules.forEach(module => {
                try { module.instance.dispose?.(); } catch {}
            });
            throw error;
        }

        // Commit the compiled graph atomically before running module lifecycle hooks
        // so a faulty dispose/connect hook can never leave process() running disposed instances.
        this.modules = nextModules;
        this.rebuildModuleCaches(nextModules);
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
        this.syncHoverProbe();

        topology.modules.forEach(specification => {
            const module = nextModules[specification.id];
            const retained = module.instance === previousModules[specification.id]?.instance;
            Object.entries(specification.params || {}).forEach(([param, value]) => {
                // These paths can change on the audio thread between telemetry ticks.
                // Retained instances already received live panel edits via setWorkletParam.
                if (!retained || !module.def.telemetry?.params?.includes(param)) setNestedValue(module.instance.params, param, value);
            });
        });

        const nextInputs = new Set(topology.cables.map(cable => `${cable.toModule}\u0000${cable.toPort}`));
        const previousInputs = new Set((previousTopology?.cables || [])
            .map(cable => `${cable.toModule}\u0000${cable.toPort}`));
        topology.cables.forEach(cable => {
            const inputKey = `${cable.toModule}\u0000${cable.toPort}`;
            const previousModule = previousModules[cable.toModule];
            const nextModule = nextModules[cable.toModule];
            const retainedInstance = previousModule?.instance === nextModule?.instance;
            if (!retainedInstance || !previousInputs.has(inputKey)) {
                try { nextModule?.instance.onInputConnected?.(cable.toPort); } catch {}
            }
        });
        (previousTopology?.cables || []).forEach(cable => {
            if (nextInputs.has(`${cable.toModule}\u0000${cable.toPort}`)) return;
            const module = nextModules[cable.toModule];
            if (!module || module.instance !== previousModules[cable.toModule]?.instance) return;
            const port = getModulePort(module.def, 'input', cable.toPort);
            const input = getNestedValue(module.instance.inputs, cable.toPort);
            input.fill(port.voltage.normal);
            try { module.instance.onInputDisconnected?.(cable.toPort); } catch {}
        });
        Object.entries(previousModules).forEach(([id, module]) => {
            if (nextModules[id]?.instance === module.instance) return;
            try { module.instance.dispose?.(); } catch {}
            try { this.postModuleEvents(id, module); } catch {}
        });

        this.port.postMessage({ type: 'topology-active', revision: topology.revision });
    }

    shutdown() {
        this.stopped = true;
        this.cancelOutputCapture('audio-not-running', 'Audio stopped.');
        const currentModules = this.modules;
        this.modules = {};
        this.moduleEntries = [];
        this.outputModules = [];
        this.lastTopology = null;
        this.disabled.clear();
        this.lastParamSnapshots.clear();
        this.lastHistorySnapshots.clear();
        this.hoverProbe = null;
        resetSocketAccumulator(this.hoverProbeAcc);
        Object.entries(currentModules).forEach(([id, module]) => {
            try { module.instance.dispose?.(); } catch {}
            try { this.postModuleEvents(id, module); } catch {}
        });
    }

    validateControl(update) {
        if (!update || typeof update !== 'object') throw new Error('Unsupported control message');
        if (update.type === 'midi') {
            if (!Array.isArray(update.data) || update.data.length === 0) throw new Error('Missing MIDI data');
            return;
        }
        if (update.type !== 'param') throw new Error('Unsupported control message');
        const module = this.modules[update.moduleId];
        if (!module) throw new Error(`Module instance "${update.moduleId}" not found`);
        assertModuleParam(module.def, update.param, update.value);
    }

    applyControl(update) {
        if (update.type === 'midi') this.midi.push(update.data, update.audioTime, currentTime);
        else {
            setWorkletParam(this.modules[update.moduleId], update.param, update.value);
            if (Number.isSafeInteger(update.serial) && update.serial >= this.paramSerial) {
                this.paramSerial = update.serial;
            }
        }
    }

    handleMessage(message) {
        if (!message || typeof message !== 'object') return;
        try {
            if (message.type === 'shutdown') this.shutdown();
            else if (message.type === 'topology') this.activateTopology(message.topology, { replace: message.replace });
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
                if (!Array.isArray(message.updates)) throw new Error('Unsupported control batch');
                for (const update of message.updates) this.validateControl(update);
                for (const update of message.updates) this.applyControl(update);
            } else if (message.type === 'param' || message.type === 'midi') {
                this.validateControl(message);
                this.applyControl(message);
            }
            else if (message.type === 'set-socket-probe') this.setHoverProbe(message.target);
            else if (message.type === 'retry') {
                this.disabled.delete(message.moduleId);
                if (this.hoverProbe?.moduleId === message.moduleId) this.syncHoverProbe();
            }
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
                for (let i = 0; i < this.moduleEntries.length; i += 1) {
                    const [id, module] = this.moduleEntries[i];
                    if (module.def.captureRuntimeState) {
                        states[id] = module.def.captureRuntimeState(module.instance);
                    }
                    const paths = module.def.telemetry?.params;
                    if (paths?.length) {
                        const params = {};
                        for (let j = 0; j < paths.length; j += 1) {
                            const path = paths[j];
                            params[path] = getNestedValue(module.instance.params, path);
                        }
                        updates[id] = { params };
                    }
                }
                if (Object.keys(updates).length) this.postTelemetry(updates);
                this.port.postMessage({ type: 'runtime-state', requestId: message.requestId, states });
            }
        } catch (error) {
            if (message?.type === 'module-command') {
                this.port.postMessage({ type: 'module-command-result', requestId: message.requestId, error: error.message });
            } else {
                this.port.postMessage({ type: 'host-error', message: error.message, revision: message?.topology?.revision });
            }
        }
    }

    resolveHoverProbeBuffer(probe) {
        const module = this.modules[probe.moduleId];
        if (!module || this.disabled.has(probe.moduleId)) {
            probe.buffer = null;
            return;
        }
        const portSpec = getModulePort(module.def, probe.direction, probe.port);
        if (!portSpec || portSpec.signal === 'octo-link') {
            probe.buffer = null;
            return;
        }
        const bag = probe.direction === 'input' ? module.instance.inputs : module.instance.outputs;
        const buffer = getNestedValue(bag, portSpec.port);
        probe.buffer = buffer instanceof Float32Array ? buffer : null;
    }

    syncHoverProbe() {
        if (!this.hoverProbe) return;
        const previous = this.hoverProbe.buffer;
        this.resolveHoverProbeBuffer(this.hoverProbe);
        if (this.hoverProbe.buffer !== previous) resetSocketAccumulator(this.hoverProbeAcc);
    }

    setHoverProbe(target) {
        if (!target || typeof target !== 'object') {
            this.hoverProbe = null;
            resetSocketAccumulator(this.hoverProbeAcc);
            return;
        }
        const { probeId, moduleId, direction, port } = target;
        if (!Number.isSafeInteger(probeId) || probeId < 1 || typeof moduleId !== 'string' || !moduleId ||
            (direction !== 'input' && direction !== 'output') || typeof port !== 'string' || !port) {
            this.hoverProbe = null;
            resetSocketAccumulator(this.hoverProbeAcc);
            return;
        }
        resetSocketAccumulator(this.hoverProbeAcc);
        this.hoverProbe = { probeId, moduleId, direction, port, buffer: null };
        this.resolveHoverProbeBuffer(this.hoverProbe);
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
        if (typeof module.instance.drainEvents !== 'function') return;
        const events = module.instance.drainEvents();
        if (!events || events.length === 0) return;
        for (let i = 0; i < events.length; i += 1) {
            const event = events[i];
            this.port.postMessage({ type: 'module-event', moduleId: id, event }, collectTransferables(event));
        }
    }

    process(_inputs, outputs) {
        if (this.stopped) return false;
        const measureLoad = this.lastTopology !== null && (++this.renderBlocks & 15) === 0;
        const blockStarted = (this.profiling.enabled || measureLoad) ? profileNow() : 0;
        const output = outputs[0];
        const left = output?.[0];
        if (!left) return true;
        const hasRight = Boolean(output?.[1] && output[1] !== left);
        const right = hasRight ? output[1] : left;
        if (left.length !== this.blockSize) {
            this.blockSize = left.length;
            if (this.lastTopology) {
                try {
                    const modules = this.lastTopology.modules.map(spec => {
                        const module = this.modules[spec.id];
                        if (!module) return spec;
                        const nextSpec = { ...spec, params: { ...module.instance.params } };
                        if (typeof module.def.captureRuntimeState === 'function') {
                            nextSpec.runtimeState = module.def.captureRuntimeState(module.instance);
                        }
                        return nextSpec;
                    });
                    this.activateTopology({ ...this.lastTopology, modules }, { replace: true });
                } catch (error) {
                    this.port.postMessage({ type: 'host-error', message: error.message, revision: this.lastTopology?.revision });
                }
            }
        }
        left.fill(0);
        if (hasRight) right.fill(0);
        this.midi.beginBlock(currentTime, sampleRate, this.blockSize);
        this.processContext.time = currentTime;
        this.processContext.sampleRate = sampleRate;
        this.processContext.blockSize = this.blockSize;

        const order = this.graph.processOrder;
        const probe = this.hoverProbe;
        const probeInputId = probe && probe.buffer && probe.direction === 'input' ? probe.moduleId : null;
        for (let i = 0; i < order.length; i += 1) {
            const id = order[i];
            const module = this.modules[id];
            this.graph.route(id);
            if (id === probeInputId) accumulateSocketBuffer(this.hoverProbeAcc, probe.buffer);
            if (module.def.role === 'audio-output') continue;
            if (this.disabled.has(id)) continue;
            try {
                const moduleStarted = this.profiling.enabled ? profileNow() : 0;
                if (module.actionEdges.size) {
                    for (const [param, edge] of module.actionEdges) {
                        setNestedValue(module.instance.params, param, edge.next);
                        if (--edge.count === 0) module.actionEdges.delete(param);
                        else edge.next = 1 - edge.next;
                    }
                }
                module.instance.process(this.processContext);
                if (this.profiling.enabled) {
                    let timings = this.profiling.modules.get(id);
                    if (!timings) {
                        timings = createTimings();
                        this.profiling.modules.set(id, timings);
                    }
                    recordTiming(timings, profileNow() - moduleStarted);
                }
                this.postModuleEvents(id, module);
            } catch (error) {
                this.disabled.add(id);
                if (probe && probe.moduleId === id) {
                    probe.buffer = null;
                    resetSocketAccumulator(this.hoverProbeAcc);
                }
                zeroModuleOutputs(module);
                this.port.postMessage({ type: 'module-error', moduleId: id, message: error.message });
            }
        }
        this.graph.commitFeedback();
        // Output buffers remain intact after process(), and OCTO Receive outputs are populated inside commitFeedback().
        if (probe && probe.buffer && probe.direction === 'output') {
            accumulateSocketBuffer(this.hoverProbeAcc, probe.buffer);
        }
        this.midi.endBlock();

        const blockSize = this.blockSize;
        const invBlockSize = blockSize > 0 ? 1 / blockSize : 0;
        for (let m = 0; m < this.outputModules.length; m += 1) {
            const module = this.outputModules[m];
            if (this.disabled.has(module.id)) continue;
            try {
                const rawVolume = module.instance.params?.volume;
                const targetVolume = Number.isFinite(rawVolume)
                    ? Math.max(0, Math.min(1, rawVolume))
                    : 0.8;
                const startVolume = module.lastVolume;
                const volumeStep = (targetVolume - startVolume) * invBlockSize;
                const sourceLeft = module.instance.inputs?.L;
                const sourceRight = module.instance.inputs?.R;
                if (!sourceLeft || !sourceRight) continue;
                let peakLeft = 0;
                let peakRight = 0;
                let currentVolume = startVolume;
                for (let index = 0; index < blockSize; index += 1) {
                    if (volumeStep !== 0) currentVolume = startVolume + volumeStep * (index + 1);
                    const inputLeft = Number.isFinite(sourceLeft[index]) ? sourceLeft[index] : 0;
                    const inputRight = Number.isFinite(sourceRight[index]) ? sourceRight[index] : 0;
                    const scale = currentVolume / 5;
                    if (hasRight) {
                        left[index] += inputLeft * scale;
                        right[index] += inputRight * scale;
                    } else {
                        left[index] += 0.5 * (inputLeft + inputRight) * scale;
                    }
                    const absL = Math.abs(inputLeft);
                    const absR = Math.abs(inputRight);
                    if (absL > peakLeft) peakLeft = absL;
                    if (absR > peakRight) peakRight = absR;
                }
                module.lastVolume = targetVolume;
                if (module.instance.leds) {
                    module.instance.leds.L = Math.min(1, peakLeft / 5);
                    module.instance.leds.R = Math.min(1, peakRight / 5);
                }
            } catch (error) {
                this.disabled.add(module.id);
                this.port.postMessage({ type: 'module-error', moduleId: module.id, message: error.message });
            }
        }
        for (let index = 0; index < blockSize; index += 1) {
            const l = left[index];
            left[index] = l > 1 ? 1 : (l < -1 ? -1 : l);
            if (hasRight) {
                const r = right[index];
                right[index] = r > 1 ? 1 : (r < -1 ? -1 : r);
            }
        }
        this.captureOutputBlock(left, right);

        this.telemetryFrames += blockSize;
        if (this.telemetryFrames >= sampleRate / 30 && this.pendingTelemetry === null) {
            this.telemetryFrames = 0;
            const modules = collectTelemetryModules(this.moduleEntries, {
                acknowledgeTelemetry: this.acknowledgeTelemetry,
                lastParamSnapshots: this.lastParamSnapshots,
                lastHistorySnapshots: this.lastHistorySnapshots
            });
            // A blocked UI needs the next current snapshot, not a queue of old meter readings.
            this.pendingTelemetry = this.acknowledgeTelemetry ? ++this.telemetryToken : null;
            const socketProbe = probe && probe.buffer
                ? snapshotSocketAccumulator(this.hoverProbeAcc, probe.probeId, sampleRate)
                : null;
            if (socketProbe) resetSocketAccumulator(this.hoverProbeAcc);
            this.postTelemetry(modules, this.pendingTelemetry, socketProbe);
        }
        if (this.profiling.enabled || measureLoad) {
            const elapsed = Math.max(0, profileNow() - blockStarted);
            if (this.profiling.enabled) recordTiming(this.profiling.blocks, elapsed);
            if (measureLoad) {
                this.sampledRenderMs += elapsed;
                this.sampledFrames += blockSize;
                if (this.sampledFrames * 16 >= sampleRate) {
                    const percent = Math.round(this.sampledRenderMs * sampleRate / (10 * this.sampledFrames));
                    this.port.postMessage({ type: 'render-load', revision: this.lastTopology.revision, percent });
                    this.sampledRenderMs = this.sampledFrames = 0;
                }
            }
        }
        return true;
    }

    postTelemetry(modules, token = null, socketProbe = null) {
        const payload = { type: 'telemetry', modules, revision: this.lastTopology?.revision, paramSerial: this.paramSerial, token };
        if (socketProbe) payload.socketProbe = socketProbe;
        this.port.postMessage(payload);
    }
}

registerProcessor('eurorack-processor', EurorackProcessor);
