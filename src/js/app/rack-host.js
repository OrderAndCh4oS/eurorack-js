import { BUFFER, SAMPLE_RATE } from '../config/constants.js';
import { PATCH_LIMITS } from '../patches/limits.js';
import { createAudioWorkletEngine } from '../audio/worklet-engine.js';
import { getNestedValue, setNestedValue } from '../utils/nested-access.js';
import { applyControlEdit, assertModuleParam, getPanelHP } from '../rack/module-contract.js';
import { loadCorePlugin, pluginRegistry } from '../rack/registry.js';
import { normalizePatch } from './patch-format.js';
import { RackState } from './rack-state.js';

export class RackHost {
    constructor({
        registry = pluginRegistry,
        state = new RackState(),
        blockSize = BUFFER,
        sampleRate = SAMPLE_RATE,
        onLedUpdate = null,
        onModuleError = null,
        requestTimeoutMs = 5000,
        audioEngineFactory = createAudioWorkletEngine
    } = {}) {
        this.registry = registry;
        this.state = state;
        this.blockSize = blockSize;
        this.sampleRate = sampleRate;
        this.audioCtx = null;
        this.engine = null;
        this.topologyActivation = null;
        this.startingAudio = null;
        this.startToken = 0;
        this.stoppingAudio = null;
        this.loadingPatch = null;
        this.listeners = new Set();
        this.onLedUpdate = onLedUpdate;
        this.onModuleError = onModuleError;
        this.requestTimeoutMs = requestTimeoutMs;
        this.audioEngineFactory = audioEngineFactory;
        this.services = {};
        this.unsubscribeRegistry = registry.subscribe?.(event => this.emit({ type: 'registry', event })) || null;
        this.unsubscribeUsage = registry.addUsageResolver?.(() => (
            [...this.state.modules.values()].map(moduleState => moduleState.type)
        )) || null;
    }

    async init() {
        if (this.registry === pluginRegistry) await loadCorePlugin();
        this.state.modules.forEach(moduleState => this.createDSP(moduleState));
        return this;
    }

    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit(event) {
        this.listeners.forEach(listener => listener(event));
    }

    setService(name, value) {
        this.services[name] = value;
    }

    createDSP(moduleState) {
        if (moduleState.instance) return moduleState.instance;
        const definition = this.registry.get(moduleState.type);
        if (!definition) throw new Error(`Module type "${moduleState.type}" is not registered`);
        const dsp = definition.createDSP({
            sampleRate: this.audioCtx?.sampleRate || this.sampleRate,
            bufferSize: this.blockSize,
            blockSize: this.blockSize,
            audioCtx: null,
            services: this.services
        });
        Object.entries(moduleState.params).forEach(([param, value]) => setNestedValue(dsp.params, param, value));
        if (moduleState.runtimeState && definition.restoreRuntimeState) {
            definition.restoreRuntimeState(dsp, moduleState.runtimeState);
        }
        moduleState.instance = dsp;
        return dsp;
    }

    disposeDSP(moduleState, { captureRuntimeState = false } = {}) {
        if (!moduleState?.instance) return;
        const definition = this.registry.get(moduleState.type);
        if (captureRuntimeState && definition?.captureRuntimeState) {
            moduleState.runtimeState = definition.captureRuntimeState(moduleState.instance);
        }
        moduleState.instance.dispose?.();
        moduleState.instance = null;
    }

    addModule(type, options = {}) {
        const moduleState = this.state.addModule(type, this.registry, { ...options, useInsertionDefaults: true });
        try {
            this.createDSP(moduleState);
        } catch (error) {
            this.state.removeModule(moduleState.id);
            throw error;
        }
        if (this.registry.get(type).role !== 'spacer') this.syncTopology();
        this.emit({ type: 'module-added', moduleId: moduleState.id });
        return moduleState;
    }

    copyModules(ids) {
        return this.state.serializePatch(this.registry, new Set(ids));
    }

    async pasteModules(fragment, { row = 1, afterId = null, onApplied } = {}) {
        const patch = normalizePatch(fragment, { registry: this.registry });
        const state = this.state;
        if (!state.rows[row]) throw new Error('Choose an existing rack row to paste into.');
        if (!patch.modules.length) return { modules: [], cables: [] };
        if (state.modules.size + patch.modules.length > PATCH_LIMITS.modules) {
            throw new Error(`Rack cannot exceed the maximum of ${PATCH_LIMITS.modules} modules.`);
        }
        if (state.cables.length + patch.cables.length > PATCH_LIMITS.cables) {
            throw new Error(`Rack cannot exceed the maximum of ${PATCH_LIMITS.cables} cables.`);
        }
        const groups = new Map();
        for (const module of patch.modules) {
            if (typeof module.id !== 'string' || !Number.isSafeInteger(module.row) || module.row < 1 ||
                !Number.isSafeInteger(module.index) || module.index < 0) throw new Error('Invalid copied module placement.');
            if (!groups.has(module.row)) groups.set(module.row, []);
            groups.get(module.row).push(module);
        }
        const sourceIds = new Set(patch.modules.map(module => module.id));
        const copies = new Map();
        const cables = [];
        const addedRows = new Map();
        let nextRow = row;
        let activating = false;
        let result;
        try {
            for (const sourceRow of [...groups.keys()].sort((a, b) => a - b)) {
                const group = groups.get(sourceRow).sort((a, b) => a.index - b.index);
                const width = group.reduce((hp, module) => hp + getPanelHP(this.registry.get(module.type), patch.params[module.id]), 0);
                if (width > state.maxHPPerRow) throw new Error('The copied modules exceed the width of a rack row.');
                let target = state.getRowNumbers().find(n => n >= nextRow && state.getRowHP(n, this.registry) + width <= state.maxHPPerRow);
                if (!target) {
                    if (state.getRowCount() >= PATCH_LIMITS.rows) {
                        throw new Error(`Rack cannot exceed the maximum of ${PATCH_LIMITS.rows} rows.`);
                    }
                    target = state.addRow();
                    addedRows.set(target, state.rows[target]);
                }
                const ids = state.getRow(target);
                const anchor = target === row ? ids.indexOf(afterId) : -1;
                let index = anchor < 0 ? ids.length : anchor + 1;
                for (const original of group) {
                    const copy = state.addModule(original.type, this.registry, {
                        id: state.generateInstanceId(original.type, sourceIds),
                        row: target,
                        index: index++,
                        params: Object.hasOwn(patch.params, original.id) ? patch.params[original.id] : null,
                        releaseTransientActions: true
                    });
                    copies.set(original.id, copy);
                    this.createDSP(copy);
                }
                nextRow = target + 1;
            }
            for (const cable of patch.cables) {
                const copy = state.connect({
                    ...cable,
                    fromModule: copies.get(cable.fromModule).id,
                    toModule: copies.get(cable.toModule).id
                }, { registry: this.registry });
                if (!copy) throw new Error('Could not connect the copied modules.');
                cables.push(copy);
            }
            activating = patch.modules.some(module => this.registry.get(module.type).role !== 'spacer');
            if (activating) await this.syncTopology({ throwOnError: true });
            const activeCables = new Set(state.cables);
            result = {
                modules: [...copies.values()].filter(copy => state.getModule(copy.id) === copy),
                cables: cables.filter(cable => activeCables.has(cable))
            };
            onApplied?.(result);
        } catch (error) {
            // Other edits or a full rack replacement can finish while the audio worklet acknowledges the paste.
            const ownedRows = [...addedRows].filter(([n, entries]) => state.rows[n] === entries);
            const ownedModules = [...copies.values()].filter(copy => state.getModule(copy.id) === copy);
            for (const copy of ownedModules) {
                this.disposeDSP(copy);
                state.removeModule(copy.id);
            }
            for (const [n] of ownedRows.reverse()) {
                if (n === state.getRowCount() && !state.getRow(n).length) state.removeRow(n);
            }
            if (activating && ownedModules.length) await this.syncTopology();
            throw error;
        }
        for (const module of result.modules) this.emit({ type: 'module-added', moduleId: module.id });
        if (result.cables.length) this.emit({ type: 'cables-changed' });
        return result;
    }

    removeModule(moduleId) {
        const moduleState = this.state.getModule(moduleId);
        if (!moduleState) return null;
        this.disposeDSP(moduleState);
        const removed = this.state.removeModule(moduleId);
        if (this.registry.get(removed.type).role !== 'spacer') this.syncTopology();
        this.emit({ type: 'module-removed', moduleId });
        return removed;
    }

    removeRow(row = null) {
        const rowNumbers = this.state.getRowNumbers();
        const targetRow = row ?? rowNumbers[rowNumbers.length - 1];
        const moduleStates = (this.state.getRow(targetRow) || [])
            .map(id => this.state.getModule(id))
            .filter(Boolean);
        const result = this.state.removeRow(row);
        let removedNonSpacer = false;
        for (const moduleState of moduleStates) {
            if (this.registry.get(moduleState.type)?.role !== 'spacer') removedNonSpacer = true;
            this.disposeDSP(moduleState);
        }
        if (removedNonSpacer) this.syncTopology();
        for (const moduleId of result.removedModuleIds) {
            this.emit({ type: 'module-removed', moduleId });
        }
        if (result.removedModuleIds.length) this.emit({ type: 'cables-changed' });
        return result;
    }

    connect(connection) {
        const cable = this.state.connect(connection, { registry: this.registry });
        if (!cable) return null;
        this.syncTopology();
        this.emit({ type: 'cables-changed' });
        return cable;
    }

    moveCable(cable, connection) {
        const moved = this.state.moveCable(cable, connection, { registry: this.registry });
        if (!moved) return null;
        this.syncTopology();
        this.emit({ type: 'cables-changed' });
        return moved;
    }

    disconnect(cable) {
        const removed = this.state.removeCable(cable);
        if (removed) {
            this.syncTopology();
            this.emit({ type: 'cables-changed' });
        }
        return removed;
    }

    clearCables() {
        this.state.clearCables();
        this.syncTopology();
        this.emit({ type: 'cables-changed' });
    }

    setParam(moduleId, param, value) {
        const moduleState = this.state.getModule(moduleId);
        if (!moduleState) throw new Error(`Module instance "${moduleId}" not found`);
        const definition = this.registry.get(moduleState.type);
        assertModuleParam(definition, param, value);
        if (definition.role === 'spacer' && param === 'hp' &&
            this.state.getRowHP(moduleState.row, this.registry) - moduleState.params.hp + value > this.state.maxHPPerRow) {
            throw new Error(`Spacer does not fit in row ${moduleState.row}`);
        }
        const edited = applyControlEdit(definition, moduleState.params, param, value);
        if (!this.state.setParam(moduleId, param, value)) return false;
        const dsp = this.state.getModule(moduleId)?.instance;
        if (dsp?.params) {
            setNestedValue(dsp.params, param, value);
            if (edited) setNestedValue(dsp.params, edited, getNestedValue(moduleState.params, edited));
        }
        if (definition.role !== 'spacer') this.engine?.setParam?.(moduleId, param, value);
        this.emit({ type: 'param-changed', moduleId, param, value });
        return true;
    }

    syncTopology({ throwOnError = false, replace = false } = {}) {
        if (this.stoppingAudio) return this.stoppingAudio.then(() => this.syncTopology({ throwOnError, replace }));
        if (!this.engine) return Promise.resolve();
        const activation = this.engine.setPatchState(this.createRuntimePatchState({ includeMedia: replace }), {
            registry: this.registry,
            replace
        });
        this.topologyActivation = activation;
        const clear = () => {
            if (this.topologyActivation === activation) this.topologyActivation = null;
        };
        activation.then(clear, clear);
        if (throwOnError) return activation;
        return activation.catch(error => this.emit({ type: 'audio-error', error }));
    }

    async applyRuntimeCommand(moduleId, command, transfer = [], expected = this.state.getModule(moduleId)) {
        if (this.topologyActivation && this.engine) await this.topologyActivation;
        if (this.stoppingAudio) await this.stoppingAudio;
        if (!expected || this.state.getModule(moduleId) !== expected) throw new Error('Module instance has changed.');
        const def = this.registry.get(expected.type);
        if (!def?.applyRuntimeCommand) throw new Error('This module does not accept runtime commands.');
        if (this.engine) {
            await this.engine.sendModuleCommand(moduleId, expected.type, command, transfer);
            if (this.state.getModule(moduleId) !== expected) throw new Error('Module instance has changed.');
        } else {
            // A stopped rack owns its local media. Starting audio restores this snapshot.
            def.applyRuntimeCommand(expected.instance, structuredClone(command, { transfer }));
            expected.runtimeState = def.captureRuntimeState(expected.instance);
        }
    }

    applyTelemetry(telemetry) {
        Object.entries(telemetry || {}).forEach(([moduleId, state]) => {
            const moduleState = this.state.getModule(moduleId);
            const instance = moduleState?.instance;
            if (!instance) return;
            const paths = this.registry.get(moduleState.type)?.telemetry?.params;
            if (paths === undefined) {
                Object.assign(moduleState.params, state.params || {});
                Object.assign(instance.params || {}, state.params || {});
            } else if (state.params) {
                for (const path of paths) {
                    if (!Object.hasOwn(state.params, path)) continue;
                    setNestedValue(moduleState.params, path, state.params[path]);
                    setNestedValue(instance.params, path, state.params[path]);
                }
            }
            Object.assign(instance.leds || {}, state.leds || {});
            Object.entries(state.fields || {}).forEach(([name, value]) => {
                instance[name] = value;
            });
            Object.entries(state.methods || {}).forEach(([name, value]) => {
                instance[name] = () => value;
            });
            if (state.history?.reset) {
                const field = state.history.field || 'history';
                if (Array.isArray(instance[field])) instance[field].length = 0;
            }
            if (state.history?.append) {
                const field = state.history.field || 'history';
                if (!Array.isArray(instance[field])) instance[field] = [];
                instance[field].push(state.history.append);
                const limit = Math.max(1, state.history.limit || 1);
                while (instance[field].length > limit) instance[field].shift();
            }
        });
        this.onLedUpdate?.(Object.fromEntries(
            Object.entries(telemetry || {}).map(([id, state]) => [id, state.leds || {}])
        ));
    }

    setSocketProbe(target) {
        this.engine?.setSocketProbe?.(target);
    }

    async startAudio(audioCtx) {
        if (this.stoppingAudio) await this.stoppingAudio;
        if (this.engine) return this.engine;
        if (this.startingAudio) return this.startingAudio;
        const token = ++this.startToken;
        this.startingAudio = (async () => {
            this.audioCtx = audioCtx;
            this.sampleRate = audioCtx.sampleRate;
            let createdEngine = null;
            try {
                createdEngine = await this.audioEngineFactory({
                    audioCtx,
                    registry: this.registry,
                    onTelemetry: telemetry => this.applyTelemetry(telemetry),
                    onSocketProbe: reading => this.emit({ type: 'socket-probe', reading }),
                    onPlaybackHealth: health => this.emit({ type: 'playback-health', health }),
                    onModuleEvent: ({ moduleId, event }) => {
                        if (this.audioCtx !== audioCtx) return;
                        const moduleState = this.state.getModule(moduleId);
                        const definition = moduleState ? this.registry.get(moduleState.type) : null;
                        definition?.handleWorkletEvent?.(event, { moduleId, instance: moduleState?.instance, services: this.services, audioCtx });
                        this.emit({ type: 'module-event', moduleId, event });
                    },
                    onModuleError: diagnostic => {
                        this.onModuleError?.(diagnostic);
                        this.emit({ type: 'module-error', diagnostic });
                    },
                    onHostError: error => this.emit({ type: 'audio-error', error }),
                    requestTimeoutMs: this.requestTimeoutMs
                });
                if (token !== this.startToken) {
                    createdEngine?.stop();
                    return null;
                }
                this.engine = createdEngine;
                await this.syncTopology({ throwOnError: true, replace: true });
                if (token !== this.startToken || this.engine !== createdEngine) {
                    createdEngine?.stop();
                    if (this.engine === createdEngine) this.engine = null;
                    return null;
                }
            } catch (error) {
                createdEngine?.stop();
                if (this.engine === createdEngine) this.engine = null;
                if (this.audioCtx === audioCtx) this.audioCtx = null;
                throw error;
            }
            this.engine.start();
            this.emit({ type: 'audio-started' });
            return this.engine;
        })().finally(() => { this.startingAudio = null; });
        return this.startingAudio;
    }

    stopAudio() {
        this.startToken++;
        this.stoppingAudio ??= this.finishStoppingAudio().finally(() => { this.stoppingAudio = null; });
        return this.stoppingAudio;
    }

    async finishStoppingAudio() {
        if (this.startingAudio) {
            try { await this.startingAudio; } catch { /* Start failed or was cancelled. */ }
        }
        if (this.loadingPatch) {
            try { await this.loadingPatch; } catch { /* Capture the last active graph. */ }
        }
        // Snapshot the rack after an in-flight replacement has settled. Capturing
        // its predecessor's media under the new module IDs can corrupt both racks.
        try { await this.topologyActivation; } catch { /* Capture the last active graph. */ }
        const activeModules = new Map(this.state.modules);
        let runtimeStates = {};
        try {
            runtimeStates = await this.engine?.captureRuntimeStates?.() || {};
        } catch (error) {
            this.emit({ type: 'audio-error', error });
        }
        Object.entries(runtimeStates).forEach(([moduleId, state]) => {
            const moduleState = this.state.getModule(moduleId);
            if (!moduleState || activeModules.get(moduleId) !== moduleState) return;
            moduleState.runtimeState = state;
            const def = this.registry.get(moduleState.type);
            if (def?.applyRuntimeCommand) {
                try { def.restoreRuntimeState(moduleState.instance, state); }
                catch (error) { this.emit({ type: 'audio-error', error }); }
            }
        });
        this.engine?.stop();
        this.engine = null;
        this.topologyActivation = null;
        const context = this.audioCtx;
        this.audioCtx = null;
        this.emit({ type: 'audio-stopped' });
        return context;
    }

    loadPatch(rawPatch) {
        const priorLoad = this.loadingPatch;
        const run = async () => {
            if (priorLoad) {
                try { await priorLoad; } catch { /* Prior failed load rolled back before this load starts. */ }
            }
            if (this.startingAudio) {
                try { await this.startingAudio; } catch { /* Start failure handled by startAudio caller. */ }
            }
            if (this.stoppingAudio) await this.stoppingAudio;
            const normalized = normalizePatch(rawPatch, { registry: this.registry });
            const previous = this.state.serializePatch(this.registry);
            const previousRuntime = new Map([...this.state.modules].map(([id, moduleState]) => [id, moduleState.runtimeState]));

            try {
                this.state.modules.forEach(moduleState => this.disposeDSP(moduleState));
                this.state.loadPatch(normalized, this.registry);
                this.state.modules.forEach(moduleState => this.createDSP(moduleState));
                await this.syncTopology({ throwOnError: true, replace: true });
                this.emit({ type: 'patch-loaded' });
                return normalized;
            } catch (error) {
                this.state.modules.forEach(moduleState => this.disposeDSP(moduleState));
                this.state.loadPatch(previous, this.registry);
                this.state.modules.forEach((moduleState, id) => {
                    moduleState.runtimeState = previousRuntime.get(id);
                    this.createDSP(moduleState);
                });
                // A failed atomic activation leaves the prior worklet instances
                // intact, so rollback must resynchronize state without replacing
                // those still-valid instances.
                try {
                    await this.syncTopology({ throwOnError: true });
                } catch (rollbackError) {
                    console.error('Failed to resynchronize audio graph after patch rollback', { name: rollbackError?.name || 'Error' });
                    this.emit({ type: 'audio-error', error: rollbackError });
                }
                throw error;
            }
        };
        const current = run();
        this.loadingPatch = current;
        const clear = () => {
            if (this.loadingPatch === current) this.loadingPatch = null;
        };
        current.then(clear, clear);
        return current;
    }

    serializePatch() {
        return this.state.serializePatch(this.registry);
    }

    createRuntimePatchState({ includeMedia = true } = {}) {
        const patch = this.serializePatch();
        patch.modules = patch.modules.filter(module => {
            if (this.registry.get(module.type)?.role !== 'spacer') return true;
            delete patch.params[module.id];
            return false;
        });
        patch.modules = patch.modules.map(module => {
            // Cable edits reuse the playing sampler. Sending its saved PCM with
            // every topology would clone megabytes without changing that instance.
            if (!includeMedia && this.registry.get(module.type)?.applyRuntimeCommand) return module;
            const runtimeState = this.state.getModule(module.id)?.runtimeState;
            return runtimeState === undefined ? module : { ...module, runtimeState };
        });
        return patch;
    }

    async destroy() {
        const context = await this.stopAudio();
        await context?.close?.();
        this.state.modules.forEach(moduleState => this.disposeDSP(moduleState));
        this.unsubscribeRegistry?.();
        this.unsubscribeUsage?.();
        this.listeners.clear();
    }
}

export function createRackHost(options) {
    return new RackHost(options);
}
