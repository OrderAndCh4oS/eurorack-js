/**
 * Module Renderer
 *
 * Unified renderer that supports both declarative UI definitions
 * and custom render functions.
 */

import { createModuleToolkit } from './toolkit/index.js';
import { setSwitchValue, updateKnobRotation, updateLED } from './toolkit/components.js';
import { createContent, createModuleLabel, createPanel } from './toolkit/layout.js';
import { renderDeclarativeUI } from './declarative-panel.js';

const injectedModuleCSS = new Set();
const CLEANUPS_KEY = '__eurorackCleanups';
const PARAM_CONTROLS_KEY = '__eurorackParamControls';

function injectModuleCSS(moduleType, css) {
    if (!css || injectedModuleCSS.has(moduleType)) return;
    const style = document.createElement('style');
    style.id = `module-css-${moduleType}`;
    style.textContent = css;
    document.head.appendChild(style);
    injectedModuleCSS.add(moduleType);
}

function createBoundToolkit(moduleId, onParamChange, onCleanup, registerParamControl, preview = false, onPreviewError = null, getPanel = null) {
    const toolkit = createModuleToolkit();
    return {
        ...toolkit,
        createKnob(options) {
            const param = options.param || options.id;
            return toolkit.createKnob({
                ...options,
                moduleId,
                param,
                onChange: options.onChange || ((value) => onParamChange?.(param, value))
            });
        },
        createSwitch(options) {
            const param = options.param || options.id;
            return toolkit.createSwitch({
                ...options,
                moduleId,
                param,
                onChange: options.onChange || ((value) => onParamChange?.(param, value))
            });
        },
        createJack(options) {
            return toolkit.createJack({ ...options, moduleId });
        },
        createLED(options) {
            return toolkit.createLED({ ...options, moduleId });
        },
        createButtonBank(options) {
            const param = options.param || options.id;
            return toolkit.createButtonBank({
                ...options,
                moduleId,
                param,
                onChange: options.onChange || ((value) => onParamChange?.(param, value))
            });
        },
        createActionButton(options) {
            const param = options.param || options.id;
            return toolkit.createActionButton({
                ...options,
                moduleId,
                param,
                onCleanup,
                onChange: options.onChange || ((value) => onParamChange?.(param, value))
            });
        },
        registerParamControl(param, element, sync) {
            if (element) {
                element.dataset.module = element.dataset.module || moduleId;
                element.dataset.param = element.dataset.param || param;
            }
            registerParamControl?.(param, element, sync);
            return element;
        },
        animate(draw) {
            if (preview) {
                let cancelled = false;
                // A screenshot uses idle display state and must not start a
                // live animation loop in its offscreen rendering document.
                queueMicrotask(() => {
                    if (cancelled) return;
                    try {
                        draw();
                    } catch (error) {
                        if (onPreviewError) onPreviewError(error);
                        else throw error;
                    }
                });
                const stop = () => { cancelled = true; };
                onCleanup?.(stop);
                return stop;
            }
            let frameId = null;
            let running = true;
            const tick = () => {
                if (!running) return;
                const panel = getPanel?.();
                const ownerDoc = panel?.ownerDocument || (typeof document !== 'undefined' ? document : null);
                const isHidden = Boolean(ownerDoc?.hidden || panel?.closest?.('[hidden]'));
                if (!isHidden) draw();
                frameId = requestAnimationFrame(tick);
            };

            frameId = requestAnimationFrame(tick);

            const stop = () => {
                running = false;
                if (frameId !== null) cancelAnimationFrame(frameId);
                frameId = null;
            };

            onCleanup?.(stop);
            return stop;
        }
    };
}

export function cleanupRenderedModule(panel) {
    const cleanups = panel?.[CLEANUPS_KEY] || [];
    while (cleanups.length) {
        const cleanup = cleanups.pop();
        cleanup?.();
    }
}

function syncParamElement(element, value) {
    const knob = element.matches?.('.knob') ? element : element.querySelector?.('.knob');
    if (knob) {
        knob.dataset.value = value;
        updateKnobRotation(knob);
    }

    const sw = element.matches?.('.switch, .switch-positions') ? element : element.querySelector?.('.switch, .switch-positions');
    if (sw) {
        setSwitchValue(sw, value);
    }

    const bank = element.matches?.('.button-bank') ? element : element.querySelector?.('.button-bank');
    if (bank) {
        bank.querySelectorAll('.octave-btn').forEach(btn => {
            const selected = Number(btn.dataset.value) === value;
            btn.classList.toggle('active', selected);
            btn.setAttribute('aria-pressed', String(selected));
        });
    }

    const toggle = element.matches?.('.toggle-btn, .action-btn') ? element : element.querySelector?.('.toggle-btn, .action-btn');
    if (toggle) {
        const active = value === 1 || value === true;
        toggle.classList.toggle('active', active);
        if (toggle.dataset.actionMode !== 'trigger') toggle.setAttribute('aria-pressed', String(active));
    }
}

export function syncParamToModuleUI(panel, moduleId, param, value) {
    const controls = panel?.[PARAM_CONTROLS_KEY]?.get(param) || [];
    controls.forEach(({ element, sync }) => {
        if (sync) sync(value, element);
        else if (element) syncParamElement(element, value);
    });

    const rendered = panel?.querySelectorAll?.('.knob, .switch, .switch-positions, .button-bank, .toggle-btn, .action-btn') || [];
    for (const element of rendered) {
        if (element.dataset.module === moduleId && element.dataset.param === param) syncParamElement(element, value);
    }
}

/**
 * Render a module to DOM
 * @param {Object} definition - Module definition
 * @param {string} moduleId - Instance ID for this module
 * @param {Object} context - Rendering context
 * @param {Object} context.dsp - DSP instance
 * @param {Function} context.onParamChange - Callback for parameter changes
 * @returns {HTMLElement} Rendered module element
 */
export function renderModule(definition, moduleId, context) {
    const handleParamChange = (param, value) => {
        context.onParamChange?.(moduleId, param, value);
        if (context.dsp?.params) context.dsp.params[param] = value;
    };
    injectModuleCSS(definition.id, definition.css);
    const cleanups = [];
    const paramControls = new Map();
    const onCleanup = cleanup => {
        if (typeof cleanup === 'function') cleanups.push(cleanup);
    };
    const registerParamControl = (param, element, sync) => {
        if (!param) return;
        if (!paramControls.has(param)) paramControls.set(param, []);
        paramControls.get(param).push({ element, sync });
    };

    const panel = createPanel({
        id: moduleId,
        hp: definition.hp,
        color: definition.color,
        type: definition.id
    });
    panel[CLEANUPS_KEY] = cleanups;
    panel[PARAM_CONTROLS_KEY] = paramControls;
    const toolkit = createBoundToolkit(moduleId, handleParamChange, onCleanup, registerParamControl, context.preview === true, context.onPreviewError, () => panel);

    const panelLabel = definition.ui?.panelLabel;
    const label = createModuleLabel(panelLabel ?? definition.name);
    if (panelLabel) label.title = definition.name;
    panel.appendChild(label);

    const content = createContent();

    if (definition.render) {
        const renderInstance = {
            id: moduleId,
            type: definition.id,
            def: definition,
            dsp: context.dsp,
            element: panel,
            getModule: context.getModule
        };

        definition.render(content, {
            instance: renderInstance,
            toolkit,
            onParamChange: handleParamChange,
            onRuntimeCommand: context.onRuntimeCommand,
            onCleanup
        });
    } else if (definition.ui) {
        renderDeclarativeUI(content, definition.ui, moduleId, handleParamChange, onCleanup);
    }

    panel.appendChild(content);

    return panel;
}

/**
 * Update all LEDs for a module based on DSP state
 * @param {string} moduleId - Module ID
 * @param {Object} leds - LED state object from DSP
 * @param {Object} thresholds - Optional threshold overrides per LED
 */
export function updateModuleLEDs(moduleId, leds, thresholds = {}) {
    Object.entries(leds).forEach(([ledId, value]) => {
        const ledEl = document.getElementById(`led-${moduleId}-${ledId}`);
        if (ledEl) {
            const threshold = thresholds[ledId] || 0.1;
            updateLED(ledEl, value, threshold);
        }
    });
}
