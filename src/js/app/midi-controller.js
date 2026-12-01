import { pluginRegistry } from '../index.js';
import { createMidiManager } from '../midi/midi-manager.js';
import { initMidiSetup } from '../ui/midi-setup.js';
import { syncParamToModuleUI } from '../ui/renderer.js';
import { controlRange, getControlDomain, snapControlValue } from '../rack/control-domain.js';

export function initMidi(app) {
    // The worklet consumes the raw stream. Retaining a second event queue here would grow on every clock tick.
    app.midiManager = createMidiManager({ bufferEvents: false });
    app.host.setService('midiManager', app.midiManager);
    app.midiSetup = initMidiSetup(app);
    app.midiManager.setOnRawMidiMessage((data, receivedTime, portName) => {
        app.host.engine?.sendMidi?.(data, receivedTime);
        app.midiSetup?.observe(data, portName);
    });
    const releaseOnSuspend = event => {
        if (event.target === app.host.audioCtx && event.target.state !== 'running') app.midiManager.releaseNotes();
    };
    app.host.subscribe(({ type, moduleId, diagnostic, error }) => {
        if (type === 'audio-started') app.host.audioCtx.addEventListener?.('statechange', releaseOnSuspend);
        if (type === 'audio-error') {
            console.error('Audio engine error', { name: error?.name || 'Error', message: error?.message });
            app.patchLibrary?.notice?.('Audio sync failed. Stop and start audio again if the sound is out of date.');
        }
        if (type === 'audio-stopped' || type === 'patch-loaded' || (type === 'audio-error' && !app.host.engine?.running)) {
            app.midiManager.releaseNotes();
        }
        if (type === 'module-removed') app.midiManager.releaseNotes(moduleId);
        if (type === 'module-error') app.midiManager.releaseNotes(diagnostic.moduleId);
    });
    app.document.defaultView.addEventListener('pagehide', event => {
        if (event.persisted) return;
        app.midiManager.setOutput('');
    });
    const btn = app.document.getElementById('midiLearnBtn');
    app.midiManager.setOnMidiLearnComplete((_key, knobInfo) => {
        knobInfo.element.classList.remove('midi-learning');
        app.syncMidiMappings();
    });
    app.midiManager.setOnMidiMessage(message => app.applyMidiControl(message));
    app.midiManager.setOnConnectionChange((connected, devices) => {
        btn.title = connected
            ? `MIDI Learn - Connected: ${devices.join(', ')}`
            : 'MIDI Learn - No devices connected';
        app.midiSetup?.refresh();
    });
    app.connectMidiIfNeeded();
}

export function connectMidiIfNeeded(app, { retry = false } = {}) {
    if (!app.midiManager) return;
    const state = app.midiManager.accessState;
    if (state !== 'idle' && !(retry && state === 'unavailable')) return;
    // Trusted plugin modules may use the MIDI service in any category.
    if (app.inPlayerView && [...app.state.modules.values()].every(({ type }) =>
        pluginRegistry.getPluginForModule(type) === 'core' && pluginRegistry.get(type)?.category !== 'midi')) return;
    // A hardware permission prompt must never delay rack startup or playback.
    void app.midiManager.init().then(available => {
        app.document.getElementById('midiLearnBtn').hidden = !available;
        app.midiSetup?.refresh();
    }).catch(error => console.error('Failed to initialize MIDI:', error));
    app.midiSetup?.refresh();
}

export function toggleMidiLearnMode(app) {
    if (!app.midiManager) return;
    const btn = app.document.getElementById('midiLearnBtn');
    const active = btn.classList.toggle('midi-learn-active');
    app.midiManager.setLearnMode(active);
    app.document.body.classList.toggle('midi-learn-mode', active);
    if (!active) {
        app.document.querySelectorAll('.midi-learning').forEach(control => control.classList.remove('midi-learning'));
    }
}

export function openMidiTool(app, path) {
    app.document.defaultView?.open(path, '_blank', 'noopener,noreferrer');
}

export function applyMidiControl(app, { moduleId, paramId, value }) {
    const module = app.state.getModule(moduleId);
    const domain = getControlDomain(app.host.registry.get(module?.type), paramId);
    if (!domain || !Number.isFinite(value)) return;
    app.setPanelControl(moduleId, paramId, snapControlValue(domain, value));
}

export function setPanelControl(app, moduleId, paramId, value) {
    if (app.inPlayerView) return;
    const module = app.state.getModule(moduleId);
    const definition = app.host.registry.get(module.type);
    app.setParam(moduleId, paramId, value);
    if (definition.ui.actions?.some(action => action.param === paramId && action.editState)) {
        app.applyParamsToDOM(moduleId);
    } else {
        syncParamToModuleUI(module.element || app.document, moduleId, paramId, value);
    }
}

export function getMidiControlRange(app, control) {
    const module = app.state.getModule(control.dataset.module);
    const domain = getControlDomain(app.host.registry.get(module?.type), control.dataset.param);
    return domain ? controlRange(domain) : null;
}

export function handleParamMidiLearn(app, control, event) {
    const range = app.getMidiControlRange(control);
    if (!range) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== 'click') return;
    app.document.querySelectorAll('.midi-learning').forEach(item => item.classList.remove('midi-learning'));
    control.classList.add('midi-learning');
    app.midiManager.startLearning({
        element: control,
        moduleId: control.dataset.module,
        paramId: control.dataset.param,
        ...range
    });
}

export function syncMidiMappings(app) {
    app.state.midiMappings = app.midiManager.getMappings();
    app.updateMidiMappedIndicators();
    app.host.emit({ type: 'midi-mappings-changed' });
    app.patchLibrary?.updateActiveLabel();
}

export function updateMidiMappedIndicators(app) {
    app.document.querySelectorAll('.midi-mapped').forEach(control => control.classList.remove('midi-mapped'));
    if (!app.midiManager) return;
    Object.values(app.state.midiMappings || {}).forEach(mapping => {
        const panel = app.state.getModule(mapping?.moduleId)?.element;
        if (!panel) return;
        const control = Array.from(panel.querySelectorAll('[data-module][data-param]')).find(item => item.dataset.param === mapping.paramId);
        control?.classList.add('midi-mapped');
    });
    app.midiManager.setMappings(app.state.midiMappings || {});
}
