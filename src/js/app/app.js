import { pluginRegistry } from '../index.js';
import { PatchLibrary, isIntroductionDemoLocation, testPatchAt } from '../patch-library/index.js';
import { LocalPatchStore } from '../patches/local-patch-store.js';
import { LocalModuleStore } from '../local-modules/store.js';
import { LocalModuleRuntime } from '../local-modules/runtime.js';
import { parsePatchLocation } from '../patches/cloud-client.js';
import { getRackCloud } from './patch-preload.js';
import { getPublicCatalogue } from '../site/public-catalogue.js';
import { updateModuleLEDs } from '../ui/renderer.js';
import { RackPlayer } from '../ui/rack-player.js';
import { RackSelection } from '../ui/rack-selection.js';
import { RackState } from './rack-state.js';
import { createRackHost } from './rack-host.js';
import { createPatchWorkbench } from '../patch-script/workbench.js';
import { createRackDebugger } from '../ui/rack-debugger.js';
import { registerRackTools } from './webmcp.js';
import { createAudioAnalysis } from '../audio/audio-analysis.js';
import { RackActivity } from './rack-activity.js';
import { initRackAnalysis } from '../ui/rack-analysis.js';
import {
    SOCKET_TOOLTIP_STORAGE_KEY,
    applySavedSocketTooltips,
    createSocketInspector,
    setSocketTooltips
} from '../ui/socket-inspector.js';
import { normalizePatch } from './patch-format.js';
import {
    PATCH_EXPORT_SCHEMA,
    PATCH_EXPORT_VERSION,
    createPatchExport,
    exportCurrentPatchToFile,
    getCurrentPatchName,
    getPatchUrl,
    getPatchUrlOptions,
    loadPatchFromUrlHash,
    sharePatchUrl,
    updatePatchUrl,
    writeClipboardText
} from './patch-io.js';
import {
    CABLE_OPACITY_STORAGE_KEY,
    addCable,
    applySavedCableOpacity,
    cancelCableDrag,
    clearAllCables,
    clearVisualCables,
    confirmClearAllCables,
    createCablePreview,
    endCableDrag,
    markConnectedJacks,
    moveCable,
    removeCable,
    removeVisualCable,
    renderAllCables,
    renderCable,
    renderStateCables,
    setCableOpacity,
    startCableDrag,
    updateCablePreview
} from './cable-controller.js';
import {
    DRAG_THRESHOLD_PX,
    PANEL_CONTROLS,
    cancelModuleDrag,
    findDropPosition,
    finishModuleDrag,
    handleModuleDragEnd,
    handleModuleDragMove,
    handleModuleMouseDown,
    startModuleDrag
} from './module-drag-controller.js';
import {
    applyMidiControl,
    connectMidiIfNeeded,
    getMidiControlRange,
    handleParamMidiLearn,
    initMidi,
    openMidiTool,
    setPanelControl,
    syncMidiMappings,
    toggleMidiLearnMode,
    updateMidiMappedIndicators
} from './midi-controller.js';
import {
    addModule,
    addRackRow,
    applyParamsToDOM,
    createRackRowElement,
    getRackRowElements,
    getRowNumberFromElement,
    markEmptyRows,
    mountModulePanel,
    pasteModules,
    populateSidebar,
    removeModule,
    removeRackRow,
    rerenderRack,
    syncRowElements
} from './rack-dom.js';

export {
    PATCH_EXPORT_SCHEMA,
    PATCH_EXPORT_VERSION,
    CABLE_OPACITY_STORAGE_KEY,
    SOCKET_TOOLTIP_STORAGE_KEY,
    createPatchExport
};

export class EurorackApp {
    constructor(documentRef = document, cloud) {
        this.document = documentRef;
        this.cloud = cloud;
        this.host = createRackHost({
            registry: pluginRegistry,
            state: new RackState(),
            onLedUpdate: ledStates => this.updateLEDs(ledStates),
            onModuleError: ({ moduleId, error }) => console.error(`Module "${moduleId}" disabled:`, error)
        });
        this.state = this.host.state;
        this.selection = new RackSelection(this);
        this.audioCtx = null;
        this.engine = null;
        this.audioTransitionPending = false;
        this.midiManager = null;
        this.visualCables = [];
        this.colorIndex = 0;
        this.dragState = null;
        this.previewPath = null;
        this.draggedModule = null;
        this.pendingModuleDrag = null;
        this.draggedModuleEl = null;
        this.dropIndicator = null;
        this.lastCtrlClickJack = null;
        this.ctrlClickCycleIndex = 0;
        this.theme = 'industrial';
        this.cablesFullOpacity = true;
        this.socketTooltipsEnabled = true;
        this.patchWorkbench = null;
        this.rackDebugger = null;
        this.patchLibrary = null;
        this.localPatches = new LocalPatchStore();
        this.localModules = new LocalModuleStore();
        this.localModuleRuntime = new LocalModuleRuntime({ store: this.localModules, registry: pluginRegistry });
    }

    async init() {
        await this.host.init();
        this.cacheElements();
        this.applySavedCableOpacity();
        this.applySavedSocketTooltips();
        this.populateSidebar();
        this.host.subscribe(event => {
            if (event.type === 'playback-health') {
                const badge = this.document.getElementById('audioLoadWarning');
                if (badge) {
                    badge.hidden = !event.health?.overloaded;
                    if (!badge.hidden) {
                        const load = event.health.renderLoadPercent;
                        badge.textContent = load == null ? 'Audio overload' : `Audio overload · DSP ${load}%`;
                    }
                }
            }
            if (event.type === 'registry') this.populateSidebar();
            if (event.type === 'param-changed') {
                const module = this.state.getModule(event.moduleId);
                if (module?.type === 'spacer' && module.element) {
                    module.element.dispatchEvent(new this.document.defaultView.Event('spacer-change'));
                    if (event.param === 'hp') {
                        this.renderAllCables();
                        this.player?.fit();
                    }
                }
            }
        });
        this.bindEvents();
        this.initMidi();
        this.initPatchBank();
        const recovered = await this.patchLibrary?.run(() => this.patchLibrary.restoreDraft());
        const entry = new URL(window.location.href);
        if (this.patchLibrary && entry.pathname === '/' && !entry.hash && entry.searchParams.get('new') === '1') {
            // Consume the navigation action once, including when a sign-in draft needs the discard prompt.
            this.patchLibrary.setLocation(null);
            if (!this.inPlayerView) await this.patchLibrary.run(() => this.patchLibrary.newPatch());
        } else if (!recovered) {
            if (this.patchLibrary) {
                await this.patchLibrary.run(() => {
                    if (isIntroductionDemoLocation(window.location) || testPatchAt(window.location)) return this.patchLibrary.loadLocation();
                    const location = parsePatchLocation(window.location.hash, window.location.pathname);
                    if (location?.source === 'cloud' || location?.source === 'local') {
                        void this.patchLibrary.run(() => this.patchLibrary.loadLocation());
                        return;
                    }
                    return this.loadPatchFromUrlHash();
                });
            } else {
                await this.loadPatchFromUrlHash();
            }
        }
        this.patchWorkbench = createPatchWorkbench({
            app: this,
            document: this.document,
            registry: pluginRegistry,
            moduleStore: this.localModules
        }).init();
        this.rackDebugger = createRackDebugger({
            app: this,
            document: this.document,
            registry: pluginRegistry
        }).init();
        // Feature detection keeps the normal instrument independent of experimental browser support.
        this.audioAnalysis = createAudioAnalysis({ host: this.host, getRevision: () => this.patchWorkbench.drafts.observe().revision });
        const activity = new RackActivity();
        const panel = initRackAnalysis({
            document: this.document,
            host: this.host,
            analysis: this.audioAnalysis,
            activity,
            redrawCables: () => this.renderAllCables()
        });
        this.socketInspector = createSocketInspector({
            host: this.host,
            document: this.document,
            enabled: this.socketTooltipsEnabled
        });
        this.document.defaultView?.addEventListener('pagehide', event => {
            if (event.persisted) return;
            this.socketInspector?.dispose();
            this.audioAnalysis.dispose();
            panel?.dispose();
            this.midiManager?.dispose();
            this.midiSetup?.dispose?.();
            this.localModuleRuntime.dispose();
            void this.host.destroy().catch(error => {
                console.warn('Rack host teardown failed on pagehide', { name: error?.name || 'Error' });
            });
        });
        void registerRackTools({ document: this.document, workbench: this.patchWorkbench, registry: pluginRegistry, analysis: this.audioAnalysis, activity })
            .then(adapter => { this.webmcp = adapter; });
        this.markEmptyRows();
    }

    cacheElements() {
        this.cableSvg = this.document.getElementById('cable-svg');
        this.rackContainer = this.document.getElementById('rack-container');
        this.startButton = this.document.getElementById('startButton');
        this.cableOpacityToggle = this.document.getElementById('cableOpacityToggle');
        this.socketTooltipToggle = this.document.getElementById('socketTooltipToggle');
        this.syncRowElements();
    }

    bindEvents() {
        this.player = new RackPlayer(this);
        this.player.bind();
        // Capture the whole assignment gesture before a pad, momentary button,
        // binary switch, or native select can change its value.
        const learnGesture = event => {
            if (!this.midiManager?.isLearnMode) return;
            const control = event.target.closest?.('[data-module][data-param]');
            if (control) this.handleParamMidiLearn(control, event);
        };
        for (const type of ['pointerdown', 'pointerup', 'pointerleave', 'pointercancel', 'mousedown', 'click', 'change']) {
            this.document.addEventListener(type, learnGesture, true);
        }
        this.document.addEventListener('mousedown', event => this.handleMouseDown(event), true);
        this.document.addEventListener('click', event => this.handleClick(event));
        this.document.addEventListener('mousemove', event => this.handleMouseMove(event));
        this.document.addEventListener('mouseup', event => this.handleMouseUp(event));
        this.document.addEventListener('contextmenu', event => {
            const panelToggle = event.ctrlKey && event.target.closest('.rack-row .module') && !event.target.closest(PANEL_CONTROLS);
            if (event.target.closest('.jack') || panelToggle) event.preventDefault();
        });
        this.document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && this.dragState) {
                event.preventDefault();
                this.cancelCableDrag();
                return;
            }
            if (event.key === 'Escape' && (this.draggedModule || this.pendingModuleDrag)) {
                event.preventDefault();
                this.cancelModuleDrag();
                return;
            }
            if (event.key === 'Escape' && this.midiManager?.isLearnMode) {
                this.toggleMidiLearnMode();
            }
        });
        this.selection.bind(this.rackContainer);

        window.addEventListener('resize', () => this.renderAllCables());
        window.addEventListener('blur', () => {
            this.cancelCableDrag();
            this.cancelModuleDrag();
        });
        this.rackContainer?.addEventListener('scroll', () => this.renderAllCables(), { passive: true });

        this.startButton.addEventListener('click', () => { void this.toggleAudio(); });
        this.document.getElementById('clearCables').addEventListener('click', () => { void this.confirmClearAllCables(); });
        this.document.getElementById('sharePatch')?.addEventListener('click', () => this.sharePatchUrl());
        this.document.getElementById('midiLearnBtn').addEventListener('click', () => this.toggleMidiLearnMode());
        this.document.getElementById('midiControllerBtn').addEventListener('click', () => this.openMidiTool('/midi-controller.html'));
        this.document.getElementById('midiDrumControllerBtn').addEventListener('click', () => this.openMidiTool('/midi-drum-controller.html'));
        this.cableOpacityToggle?.addEventListener('click', () => this.toggleCableOpacity());
        this.socketTooltipToggle?.addEventListener('click', () => this.toggleSocketTooltips());
        this.document.getElementById('addRackRow')?.addEventListener('click', () => this.addRackRow());
        this.document.getElementById('removeRackRow')?.addEventListener('click', () => this.removeRackRow());
    }

    get inPlayerView() {
        return this.document.body.classList.contains('rack-player');
    }

    setPlayerMode(player) {
        this.document.body.classList.toggle('rack-player', player);
        this.rackContainer.setAttribute('aria-label', player ? 'Rack player' : 'Rack editor');
        this.player.panels.inert = player;
        this.player.panels.setAttribute('aria-hidden', String(player));
        if (player) this.player.stage.setAttribute('role', 'img');
        else {
            this.player.stage.removeAttribute('role');
            this.player.stage.removeAttribute('aria-label');
        }
        this.updateTransport();
        if (player) {
            this.document.querySelector('#spacerPicker[open]')?.close();
            this.cancelCableDrag();
            this.cancelModuleDrag();
            this.selection.clear();
            if (this.midiManager?.isLearnMode) this.toggleMidiLearnMode();
            if (this.rackDebugger?.enabled) this.rackDebugger.toggle(false);
            if (this.patchWorkbench?.drawer && !this.patchWorkbench.drawer.hidden) this.patchWorkbench.toggle(false);
            const analysis = this.document.getElementById('analysisToggle');
            if (analysis?.getAttribute('aria-expanded') === 'true') analysis.click();
        }
        this.connectMidiIfNeeded();
    }

    get themeMode() {
        return this.document.body.classList.contains('theme-dark') ? 'dark' : 'light';
    }

    setParam(moduleId, param, value) { this.host.setParam(moduleId, param, value); }
    getDSP(moduleId) { return this.state.getModule(moduleId)?.instance || null; }
    syncEngineModules() { this.host.syncTopology(); this.engine = this.host.engine; }

    updateTransport() {
        if (!this.startButton) return;
        const playing = !!this.host.engine;
        this.startButton.textContent = playing ? 'Stop' : this.inPlayerView ? 'Play' : '▶ Start';
        this.startButton.classList.toggle('active', playing);
        this.startButton.disabled = this.audioTransitionPending || !!this.document.getElementById('savedPatchLoadStatus') ||
            (this.inPlayerView && !playing && !this.state.modules.size);
    }

    async toggleAudio() {
        if (this.audioTransitionPending) return;
        this.audioTransitionPending = true;
        this.updateTransport();
        let startingContext;
        try {
            if (this.host.engine) {
                const context = await this.host.stopAudio();
                await context?.close();
            } else {
                startingContext = new (window.AudioContext || window.webkitAudioContext)();
                await startingContext.resume();
                await this.host.startAudio(startingContext);
            }
        } catch (error) {
            console.error('Audio transport transition failed', { name: error?.name || 'Error', message: error?.message });
            if (startingContext && startingContext.state !== 'closed') {
                await startingContext.close().catch(closeError => {
                    console.warn('Could not close failed AudioContext', { name: closeError?.name || 'Error' });
                });
            }
            const message = error?.message || 'Could not start or stop audio. Try again.';
            if (this.patchLibrary?.notice) this.patchLibrary.notice(message);
            else alert(message);
        } finally {
            this.audioCtx = this.host.audioCtx;
            this.engine = this.host.engine;
            this.audioTransitionPending = false;
            this.updateTransport();
        }
    }

    updateLEDs(ledStates) {
        if (this.document?.hidden) return;
        const rackView = this.rackViewEl?.isConnected ? this.rackViewEl : (this.rackViewEl = this.document?.getElementById?.('rackView') || null);
        if (rackView?.hidden) return;
        Object.entries(ledStates).forEach(([moduleId, leds]) => updateModuleLEDs(moduleId, leds));
    }

    handleMouseDown(event) {
        if (this.inPlayerView) return;
        const jack = event.target.closest('.jack');
        if (jack) {
            event.preventDefault();
            if (event.button === 2) {
                const cable = this.visualCables.find(c => c.fromEl === jack || c.toEl === jack);
                if (cable) this.removeCable(cable);
            } else if (event.button === 0) {
                this.startCableDrag(jack, event);
            }
        }
    }

    handleClick(event) {
        const toggleBtn = event.target.closest('.toggle-btn');
        if (!toggleBtn || toggleBtn.dataset.rendererManaged === 'true') return;

        event.preventDefault();
        const moduleId = toggleBtn.dataset.module;
        const param = toggleBtn.dataset.param;
        const value = toggleBtn.classList.toggle('active') ? 1 : 0;
        this.setParam(moduleId, param, value);
    }

    handleMouseMove(event) {
        if (this.dragState) this.updateCablePreview(event);
        const pending = this.pendingModuleDrag;
        if (pending && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) >= DRAG_THRESHOLD_PX) {
            this.pendingModuleDrag = null;
            this.startModuleDrag(pending.element);
        }
        if (this.draggedModule) this.handleModuleDragMove(event);
    }

    handleMouseUp(event) {
        this.pendingModuleDrag = null;
        if (this.dragState) {
            this.endCableDrag(event.target?.closest?.('.jack') || null);
        }
        if (this.draggedModule) {
            this.handleModuleDragEnd();
        }
    }

    initPatchBank() {
        if (this.document.getElementById('patchLibrary')) {
            this.patchLibrary = new PatchLibrary({
                app: this,
                local: this.localPatches,
                cloud: this.cloud,
                publicCatalogue: getPublicCatalogue(this.document)
            }).init();
        }
    }

    async loadPatchState(patchState, { managed = false, beforeApply = null, edit = false, signal, skipPrompt = false } = {}) {
        if (this.patchLibrary && !managed) return this.patchLibrary.replaceState(patchState, null, { beforeApply, edit, signal, skipPrompt });
        signal?.throwIfAborted();
        await this.localModuleRuntime.preparePatch(patchState);
        signal?.throwIfAborted();
        const normalized = normalizePatch(patchState, { registry: pluginRegistry });
        beforeApply?.();
        try {
            await this.host.loadPatch(normalized);
            this.rerenderRack();
            return true;
        } catch (error) {
            this.rerenderRack();
            throw error;
        }
    }

    // Rack DOM and module panel mounting
    getRackRowElements() { return getRackRowElements(this); }
    createRackRowElement(row) { return createRackRowElement(this, row); }
    syncRowElements() { return syncRowElements(this); }
    getRowNumberFromElement(rowEl) { return getRowNumberFromElement(rowEl); }
    populateSidebar() { return populateSidebar(this); }
    markEmptyRows() { return markEmptyRows(this); }
    addRackRow() { return addRackRow(this); }
    removeRackRow(row) { return removeRackRow(this, row); }
    addModule(type, options) { return addModule(this, type, options); }
    pasteModules(fragment, destination) { return pasteModules(this, fragment, destination); }
    renderModule(id) { return mountModulePanel(this, id); }
    rerenderRack() { return rerenderRack(this); }
    removeModule(id) { return removeModule(this, id); }
    applyParamsToDOM(moduleId) { return applyParamsToDOM(this, moduleId); }

    // Module drag-and-drop
    handleModuleMouseDown(event) { return handleModuleMouseDown(this, event); }
    startModuleDrag(moduleEl) { return startModuleDrag(this, moduleEl); }
    findDropPosition(rowEl, clientX) { return findDropPosition(this, rowEl, clientX); }
    handleModuleDragMove(event) { return handleModuleDragMove(this, event); }
    handleModuleDragEnd() { return handleModuleDragEnd(this); }
    cancelModuleDrag() { return cancelModuleDrag(this); }
    finishModuleDrag() { return finishModuleDrag(this); }

    // Cables and cable opacity
    applySavedCableOpacity() { return applySavedCableOpacity(this); }
    setCableOpacity(fullOpacity, options) { return setCableOpacity(this, fullOpacity, options); }
    toggleCableOpacity() { this.setCableOpacity(!this.cablesFullOpacity); }
    applySavedSocketTooltips() { return applySavedSocketTooltips(this); }
    setSocketTooltips(enabled, options) { return setSocketTooltips(this, enabled, options); }
    toggleSocketTooltips() { this.setSocketTooltips(!this.socketTooltipsEnabled); }
    startCableDrag(jackEl, event) { return startCableDrag(this, jackEl, event); }
    createCablePreview(color) { return createCablePreview(this, color); }
    updateCablePreview(event) { return updateCablePreview(this, event); }
    endCableDrag(targetJack) { return endCableDrag(this, targetJack); }
    cancelCableDrag() { return cancelCableDrag(this); }
    addCable(fromJack, toJack, options) { return addCable(this, fromJack, toJack, options); }
    moveCable(cable, fromJack, toJack) { return moveCable(this, cable, fromJack, toJack); }
    removeCable(cable) { return removeCable(this, cable); }
    removeVisualCable(cable) { return removeVisualCable(this, cable); }
    confirmClearAllCables() { return confirmClearAllCables(this); }
    clearAllCables() { return clearAllCables(this); }
    clearVisualCables() { return clearVisualCables(this); }
    renderStateCables(cables) { return renderStateCables(this, cables); }
    renderCable(cable) { return renderCable(this, cable); }
    renderAllCables() { return renderAllCables(this); }
    markConnectedJacks() { return markConnectedJacks(this); }

    // Patch URLs, clipboard sharing and JSON export
    getPatchUrlOptions() { return getPatchUrlOptions(); }
    updatePatchUrl(patch, preparedUrl) { return updatePatchUrl(this, patch, preparedUrl); }
    loadPatchFromUrlHash() { return loadPatchFromUrlHash(this); }
    getPatchUrl(patch) { return getPatchUrl(this, patch); }
    writeClipboardText(text) { return writeClipboardText(text); }
    sharePatchUrl() { return sharePatchUrl(this); }
    getCurrentPatchName(fallback) { return getCurrentPatchName(this, fallback); }
    exportCurrentPatchToFile() { return exportCurrentPatchToFile(this); }

    // MIDI lifecycle and MIDI Learn
    initMidi() { return initMidi(this); }
    connectMidiIfNeeded(options) { return connectMidiIfNeeded(this, options); }
    toggleMidiLearnMode() { return toggleMidiLearnMode(this); }
    openMidiTool(path) { return openMidiTool(this, path); }
    applyMidiControl(message) { return applyMidiControl(this, message); }
    setPanelControl(moduleId, paramId, value) { return setPanelControl(this, moduleId, paramId, value); }
    getMidiControlRange(control) { return getMidiControlRange(this, control); }
    handleParamMidiLearn(control, event) { return handleParamMidiLearn(this, control, event); }
    syncMidiMappings() { return syncMidiMappings(this); }
    updateMidiMappedIndicators() { return updateMidiMappedIndicators(this); }
}

async function initApp() {
    const app = new EurorackApp(document, getRackCloud());
    await app.init();
    window.eurorackApp = app;
    return app;
}

// The async entry follows the rack markup, so unrelated deferred scripts
// (including analytics) need not finish before the instrument can open.
if (typeof document !== 'undefined' && document.getElementById('rackBootstrap')?.src === import.meta.url) {
    void initApp().catch(error => {
        console.error('Rack initialization failed', { name: error?.name || 'Error', message: error?.message });
    });
}
