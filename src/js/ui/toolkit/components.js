import { snapKnobValue } from '../../rack/control-domain.js';

/**
 * Module Toolkit - Component Factories
 *
 * Provides factory functions for creating standard module UI components:
 * knobs, jacks, switches, LEDs, and button banks.
 */

/**
 * Create a knob element with drag interaction
 * @param {Object} options
 * @param {string} options.id - Unique identifier
 * @param {string} options.label - Display label
 * @param {string} options.moduleId - Parent module ID
 * @param {number} options.value - Current value
 * @param {number} options.min - Minimum value
 * @param {number} options.max - Maximum value
 * @param {number} options.step - Step increment (0 for continuous)
 * @param {Function} options.onChange - Callback when value changes
 * @returns {HTMLElement} Knob container element
 */
export function createKnob({
    id,
    label,
    moduleId,
    value = 0.5,
    min = 0,
    max = 1,
    step = 0,
    param = id,
    small = false,
    onChange
}) {
    const container = document.createElement('div');
    container.className = 'knob-container';

    const knob = document.createElement('div');
    knob.className = `knob${small ? ' knob-sm' : ''}`;
    knob.id = `knob-${moduleId}-${id}`;
    knob.dataset.module = moduleId;
    knob.dataset.param = param;
    knob.dataset.value = value;
    knob.dataset.min = min;
    knob.dataset.max = max;
    knob.dataset.step = step;
    knob.setAttribute('aria-label', label);

    const labelEl = document.createElement('div');
    labelEl.className = 'knob-label';
    labelEl.textContent = label;

    container.appendChild(knob);
    container.appendChild(labelEl);

    // Set initial rotation
    updateKnobRotation(knob);

    // Set up drag interaction
    setupKnobDrag(knob, onChange);

    return container;
}

/**
 * Create a jack (input/output) element
 * @param {Object} options
 * @param {string} options.id - Port identifier (matches DSP input/output name)
 * @param {string} options.label - Display label
 * @param {string} options.moduleId - Parent module ID
 * @param {string} options.direction - 'input' or 'output'
 * @param {string} options.signal - Signal classification
 * @returns {HTMLElement} Jack container element
 */
export function createJack({
    id,
    label,
    moduleId,
    direction,
    signal = 'any'
}) {
    const container = document.createElement('div');
    container.className = 'jack-container';

    const jack = document.createElement('div');
    jack.className = `jack ${direction}`;
    jack.id = `jack-${moduleId}-${id}`;
    jack.dataset.module = moduleId;
    jack.dataset.port = id;
    jack.dataset.dir = direction;
    jack.dataset.signal = signal;

    const labelEl = document.createElement('div');
    labelEl.className = 'jack-label';
    labelEl.textContent = label;

    container.appendChild(jack);
    container.appendChild(labelEl);

    return container;
}

/**
 * Create a toggle switch element
 * @param {Object} options
 * @param {string} options.id - Unique identifier
 * @param {string} options.label - Display label
 * @param {string} options.moduleId - Parent module ID
 * @param {number} options.value - Initial value (0 or 1)
 * @param {Function} options.onChange - Callback when toggled
 * @returns {HTMLElement} Switch container element
 */
export function createSwitch({
    id,
    label,
    moduleId,
    value = 0,
    param = id,
    values = [0, 1],
    positions,
    onChange
}) {
    const container = document.createElement('div');
    container.className = 'knob-container';

    const multi = values.length > 2;
    const sw = document.createElement(multi ? 'select' : 'button');
    sw.className = multi ? 'hardware-select switch-positions' : 'switch';
    sw.id = `switch-${moduleId}-${id}`;
    sw.dataset.module = moduleId;
    sw.dataset.param = param;

    sw.setAttribute('aria-label', label);
    if (multi) {
        values.forEach((choice, index) => sw.add(new Option(positions?.[index] ?? String(choice), String(choice))));
        sw.addEventListener('change', () => onChange?.(Number(sw.value)));
    } else {
        sw.type = 'button';
        sw.dataset.offValue = values[0];
        sw.addEventListener('click', () => {
            const selected = sw.classList.contains('on') ? values[0] : values[1];
            setSwitchValue(sw, selected);
            onChange?.(selected);
        });
    }
    setSwitchValue(sw, value);

    const labelEl = document.createElement('div');
    labelEl.className = 'knob-label';
    labelEl.textContent = label;

    container.appendChild(sw);
    container.appendChild(labelEl);

    return container;
}

export function setSwitchValue(element, value) {
    if (element.matches('select')) {
        element.value = String(value);
    } else {
        const on = Number(value) !== Number(element.dataset.offValue ?? 0);
        element.classList.toggle('on', on);
        element.setAttribute('aria-pressed', String(on));
    }
}

/**
 * Create an LED indicator element
 * @param {Object} options
 * @param {string} options.id - Unique identifier
 * @param {string} options.moduleId - Parent module ID
 * @param {string} options.color - LED color: 'green', 'red', or custom
 * @returns {HTMLElement} LED element
 */
export function createLED({
    id,
    moduleId,
    color = 'green'
}) {
    const led = document.createElement('div');
    led.className = `led ${color}`;
    led.id = `led-${moduleId}-${id}`;
    led.dataset.module = moduleId;
    led.dataset.led = id;
    return led;
}

/**
 * Create a button bank (e.g., for octave selection)
 * @param {Object} options
 * @param {string} options.id - Unique identifier
 * @param {string} options.label - Section label
 * @param {string} options.moduleId - Parent module ID
 * @param {number[]} options.values - Array of button values
 * @param {number} options.defaultValue - Initially selected value
 * @param {Function} options.onChange - Callback when selection changes
 * @returns {HTMLElement} Button bank container
 */
export function createButtonBank({
    id,
    label,
    moduleId,
    values,
    defaultValue,
    param = id,
    onChange
}) {
    const container = document.createElement('div');

    const labelEl = document.createElement('div');
    labelEl.className = 'section-label';
    labelEl.textContent = label;
    container.appendChild(labelEl);

    const bank = document.createElement('div');
    bank.className = 'button-bank';
    bank.setAttribute('role', 'group');
    if (label) bank.setAttribute('aria-label', label);
    bank.dataset.module = moduleId;
    bank.dataset.param = param;

    values.forEach(val => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const selected = val === defaultValue;
        btn.className = `octave-btn ${selected ? 'active' : ''}`;
        btn.setAttribute('aria-pressed', String(selected));
        btn.dataset.value = val;
        btn.textContent = val > 0 ? `+${val}` : String(val);

        btn.addEventListener('click', () => {
            bank.querySelectorAll('.octave-btn').forEach(b => {
                b.classList.remove('active');
                b.setAttribute('aria-pressed', 'false');
            });
            btn.classList.add('active');
            btn.setAttribute('aria-pressed', 'true');
            onChange?.(val);
        });

        bank.appendChild(btn);
    });

    container.appendChild(bank);
    return container;
}

/**
 * Create a parameter action button.
 * @param {Object} options
 * @param {string} options.id - Unique identifier
 * @param {string} options.label - Display label
 * @param {string} options.moduleId - Parent module ID
 * @param {string} options.mode - 'toggle', 'momentary', or 'trigger'
 * @param {Function} options.onChange - Callback when value changes
 * @param {Function} options.onCleanup - Registers teardown for pending trigger release
 * @returns {HTMLButtonElement} Action button element
 */
export function createActionButton({
    id,
    label,
    moduleId,
    mode = 'toggle',
    value = 0,
    param = id,
    durationMs = 80,
    onChange,
    onCleanup
}) {
    const button = document.createElement('button');
    button.type = 'button';
    const initialActive = value === 1 || value === true;
    button.className = `action-btn action-${mode}${initialActive ? ' active' : ''}`;
    if (mode !== 'trigger') button.setAttribute('aria-pressed', String(initialActive));
    button.dataset.module = moduleId;
    button.dataset.param = param;
    button.dataset.actionMode = mode;
    button.dataset.rendererManaged = 'true';
    button.title = label;
    button.textContent = label;

    const setActive = nextValue => {
        const active = nextValue === 1 || nextValue === true;
        button.classList.toggle('active', active);
        if (mode !== 'trigger') button.setAttribute('aria-pressed', String(active));
        onChange?.(active ? 1 : 0);
    };

    let releaseTimer = null;
    const releaseTrigger = () => {
        releaseTimer = null;
        button.classList.remove('active');
        onChange?.(0);
    };

    if (mode === 'momentary') {
        let keyHeld = false;
        button.addEventListener('pointerdown', event => {
            event.preventDefault();
            setActive(1);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(type => {
            button.addEventListener(type, () => {
                if (!keyHeld) setActive(0);
            });
        });
        button.addEventListener('keydown', event => {
            if (event.repeat || (event.key !== ' ' && event.key !== 'Enter')) return;
            event.preventDefault();
            keyHeld = true;
            setActive(1);
        });
        button.addEventListener('keyup', event => {
            if (!keyHeld || (event.key !== ' ' && event.key !== 'Enter')) return;
            event.preventDefault();
            keyHeld = false;
            setActive(0);
        });
        button.addEventListener('blur', () => {
            if (!keyHeld) return;
            keyHeld = false;
            setActive(0);
        });
    } else if (mode === 'trigger') {
        button.addEventListener('click', event => {
            event.preventDefault();
            if (releaseTimer !== null) {
                clearTimeout(releaseTimer);
                releaseTrigger();
            }
            button.classList.add('active');
            onChange?.(1);
            releaseTimer = setTimeout(releaseTrigger, durationMs);
        });
        onCleanup?.(() => {
            if (releaseTimer === null) return;
            clearTimeout(releaseTimer);
            releaseTrigger();
        });
    } else {
        button.addEventListener('click', event => {
            event.preventDefault();
            setActive(button.classList.contains('active') ? 0 : 1);
        });
    }

    return button;
}

/**
 * Create a canvas for custom visualizations
 * @param {Object} options
 * @param {number} options.width - Canvas width in pixels
 * @param {number} options.height - Canvas height in pixels
 * @param {string} options.className - Additional CSS class
 * @returns {HTMLCanvasElement} Canvas element
 */
export function createCanvas({
    width = 100,
    height = 60,
    className = 'module-canvas'
}) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.className = className;
    return canvas;
}

/**
 * Update knob visual rotation based on its value
 * @param {HTMLElement} knobEl - Knob element
 */
export function updateKnobRotation(knobEl) {
    const min = parseFloat(knobEl.dataset.min);
    const max = parseFloat(knobEl.dataset.max);
    const value = parseFloat(knobEl.dataset.value);
    const rotation = -135 + ((value - min) / (max - min)) * 270;
    knobEl.style.transform = `rotate(${rotation}deg)`;
    knobEl.setAttribute('aria-valuenow', String(value));
}

/**
 * Set up drag interaction for a knob
 * @param {HTMLElement} knobEl - Knob element
 * @param {Function} onChange - Callback when value changes
 * @param {number} travel - Vertical pixels from minimum to maximum
 */
export function setupKnobDrag(knobEl, onChange, travel = 150) {
    const doc = knobEl.ownerDocument;
    knobEl.tabIndex = 0;
    knobEl.setAttribute('role', 'slider');
    knobEl.setAttribute('aria-valuemin', knobEl.dataset.min);
    knobEl.setAttribute('aria-valuemax', knobEl.dataset.max);

    function change(value) {
        setKnobValue(knobEl, value);
        onChange?.(getKnobValue(knobEl));
    }

    function start(event) {
        if (event.button !== 0) return;
        event.preventDefault();
        const startValue = getKnobValue(knobEl);
        const wasConnected = knobEl.isConnected;
        const range = Number(knobEl.dataset.max) - Number(knobEl.dataset.min);
        const gesture = new doc.defaultView.AbortController();
        const options = { signal: gesture.signal };
        const end = () => gesture.abort();
        const move = next => {
            // A desktop mouse drag still receives document events after its panel becomes inert or detached.
            if ((wasConnected && !knobEl.isConnected) || knobEl.closest('[inert]')) return end();
            change(startValue + (event.clientY - next.clientY) * range / travel);
        };
        if (event.type === 'mousedown') {
            doc.addEventListener('mousemove', move, options);
            doc.addEventListener('mouseup', end, options);
        } else {
            knobEl.setPointerCapture(event.pointerId);
            knobEl.addEventListener('pointermove', next => { if (next.pointerId === event.pointerId) move(next); }, options);
            knobEl.addEventListener('lostpointercapture', next => { if (next.pointerId === event.pointerId) end(); }, options);
        }
        doc.defaultView.addEventListener('blur', end, options);
    }
    knobEl.addEventListener('mousedown', start);
    knobEl.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'mouse' && event.isPrimary) start(event);
    });

    // A custom panel can handle a stepped control's keys before they bubble here.
    (knobEl.parentElement || knobEl).addEventListener('keydown', event => {
        if (event.target !== knobEl || event.defaultPrevented) return;
        const min = Number(knobEl.dataset.min), max = Number(knobEl.dataset.max);
        const step = Number(knobEl.dataset.step) || (max - min) / 100;
        const value = getKnobValue(knobEl);
        switch (event.key) {
            case 'ArrowUp': case 'ArrowRight': change(value + step); break;
            case 'ArrowDown': case 'ArrowLeft': change(value - step); break;
            case 'Home': change(min); break;
            case 'End': change(max); break;
            default: return;
        }
        event.preventDefault();
    });
}

/**
 * Set knob value programmatically
 * @param {HTMLElement} knobEl - Knob element
 * @param {number} value - New value
 */
export function setKnobValue(knobEl, value) {
    const min = parseFloat(knobEl.dataset.min);
    const max = parseFloat(knobEl.dataset.max);
    knobEl.dataset.value = snapKnobValue(value, min, max, Number(knobEl.dataset.step) || 0);
    updateKnobRotation(knobEl);
}

/**
 * Get current knob value
 * @param {HTMLElement} knobEl - Knob element
 * @returns {number} Current value
 */
export function getKnobValue(knobEl) {
    return parseFloat(knobEl.dataset.value);
}

/**
 * Update LED state
 * @param {HTMLElement} ledEl - LED element
 * @param {number} value - Intensity (0-1)
 * @param {number} threshold - Activation threshold
 */
export function updateLED(ledEl, value, threshold = 0.1) {
    ledEl.classList.toggle('active', value > threshold);
}
