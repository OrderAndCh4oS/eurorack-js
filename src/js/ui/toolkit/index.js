/**
 * Module Toolkit
 *
 * A collection of helper utilities for building module UIs.
 * Provides component factories and layout helpers.
 */

export {
    createKnob,
    createJack,
    createSwitch,
    createLED,
    createButtonBank,
    createActionButton,
    createCanvas,
    updateKnobRotation,
    setupKnobDrag,
    setKnobValue,
    getKnobValue,
    updateLED
} from './components.js';

export {
    createRow,
    createSection,
    createSpacer,
    createContent,
    createModuleLabel,
    createPanel
} from './layout.js';

import {
    createKnob,
    createJack,
    createSwitch,
    createLED,
    createButtonBank,
    createActionButton,
    createCanvas,
    updateKnobRotation,
    updateLED
} from './components.js';

import {
    createRow,
    createSection,
    createSpacer,
    createContent,
    createModuleLabel,
    createPanel
} from './layout.js';

/**
 * Create a toolkit instance with all helpers bound
 * @returns {Object} Toolkit with all component and layout factories
 */
export function createModuleToolkit() {
    return {
        createKnob,
        createJack,
        createSwitch,
        createLED,
        createButtonBank,
        createActionButton,
        createCanvas,
        createRow,
        createSection,
        createSpacer,
        createContent,
        createModuleLabel,
        createPanel,
        updateKnobRotation,
        updateLED
    };
}
