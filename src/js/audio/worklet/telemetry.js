import { getNestedValue } from '../../utils/nested-access.js';

const MAX_PROFILE_SAMPLES = 4096;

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
    return { keys, children, arrayLength: Array.isArray(value) ? value.length : -1 };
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
        for (let i = 0; i < paths.length; i += 1) {
            const path = paths[i];
            consider(path, getNestedValue(instance.params, path));
        }
    }
    return changes;
}

export function collectUiState(module, previousParams) {
    const { instance, def } = module;
    const telemetry = def.telemetry;
    const fields = {};
    const fieldNames = telemetry?.fields;
    if (fieldNames) {
        for (let i = 0; i < fieldNames.length; i += 1) {
            const name = fieldNames[i];
            if (instance[name] !== undefined) fields[name] = instance[name];
        }
    }
    const methods = {};
    const methodNames = telemetry?.methods;
    if (methodNames) {
        for (let i = 0; i < methodNames.length; i += 1) {
            const name = methodNames[i];
            if (typeof instance[name] === 'function') {
                try {
                    methods[name] = instance[name]();
                } catch {
                    // UI telemetry must never interrupt audio processing.
                }
            }
        }
    }
    const paths = telemetry?.params;
    let params;
    if (previousParams) {
        params = changedParams(instance, paths, previousParams);
    } else if (paths === undefined) {
        params = { ...instance.params };
    } else {
        params = {};
        for (let i = 0; i < paths.length; i += 1) {
            const path = paths[i];
            params[path] = getNestedValue(instance.params, path);
        }
    }
    return { params, leds: { ...instance.leds }, fields, methods };
}

export function collectTelemetryModules(moduleEntries, { acknowledgeTelemetry, lastParamSnapshots, lastHistorySnapshots }) {
    const modules = {};
    for (let i = 0; i < moduleEntries.length; i += 1) {
        const [id, module] = moduleEntries[i];
        let previous = lastParamSnapshots.get(id);
        if (acknowledgeTelemetry && !previous) {
            previous = new Map();
            lastParamSnapshots.set(id, previous);
        }
        const state = collectUiState(module, previous);
        const historySpec = module.def.telemetry?.history;
        const historyField = historySpec?.field;
        const history = historyField ? module.instance[historyField] : null;
        if (Array.isArray(history)) {
            const latest = history[history.length - 1];
            if (latest && lastHistorySnapshots.get(id) !== latest) {
                state.history = {
                    field: historyField,
                    append: latest,
                    limit: Math.min(history.length, historySpec.maxEntries)
                };
                lastHistorySnapshots.set(id, latest);
            } else if (history.length === 0 && lastHistorySnapshots.has(id)) {
                state.history = { field: historyField, reset: true };
                lastHistorySnapshots.delete(id);
            }
        }
        modules[id] = state;
    }
    return modules;
}

function gatherTransferables(value, transferables, visited) {
    if (value instanceof ArrayBuffer) {
        transferables.add(value);
        return;
    }
    if (ArrayBuffer.isView(value)) {
        // Only transfer owned, full-buffer ArrayBuffers; never detach shared/Wasm memory or sub-views.
        if (value.buffer instanceof ArrayBuffer && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength) {
            transferables.add(value.buffer);
        }
        return;
    }
    if (!value || typeof value !== 'object') return;
    if (visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i += 1) gatherTransferables(value[i], transferables, visited);
        return;
    }
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) gatherTransferables(value[keys[i]], transferables, visited);
}

export function collectTransferables(value) {
    const transferables = new Set();
    gatherTransferables(value, transferables, new WeakSet());
    return transferables.size ? [...transferables] : [];
}

export function profileNow() {
    return globalThis.performance?.now?.() ?? Date.now();
}

export function createTimings() {
    return { values: [], next: 0 };
}

export function recordTiming(samples, value) {
    samples.values[samples.next] = value;
    samples.next = (samples.next + 1) % MAX_PROFILE_SAMPLES;
}

export function timingSummary(samples, deadlineMs) {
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
