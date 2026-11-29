/**
 * SEQ - 8 Step Analog Sequencer
 *
 * Based on Doepfer A-155-2 specifications.
 * A compact 8-step CV/Gate sequencer with per-step controls.
 *
 * Features:
 * - 8 step CV knobs (0-1V / 0-2V / 0-4V range selectable)
 * - Per-step gate on/off buttons
 * - 8 direction modes (up, down, 2x up, 2x down, pendulum1, 2x pendulum1, pendulum2, random)
 * - Adjustable sequence length (1-8 steps)
 * - Clock input (+3V threshold)
 * - Reset input (+3V threshold)
 * - CV output (unquantized, 0-1V / 0-2V / 0-4V)
 * - Gate output (0V / +10V while clock pulse is present)
 */

import { clamp } from '../../utils/math.js';

// Direction mode names
const DIRECTION_NAMES = ['up', 'down', '2xUp', '2xDown', 'pend1', '2xPend1', 'pend2', 'random'];

// CV range multipliers
const RANGE_MULTIPLIERS = [1, 2, 4]; // 1V, 2V, 4V

export default {
    id: 'seq',
    name: 'SEQ',
    hp: 4,
    color: 'module-color-three',
    category: 'sequencer',
    telemetry: { fields: [], methods: [] },

    css: `
        .seq-container {
            display: flex;
            flex-direction: column;
            height: 100%;
            padding: 4px 2px;
            gap: 2px;
        }
        .seq-steps {
            display: flex;
            gap: 12px;
            flex: 1;
            justify-content: center;
        }
        .seq-column {
            display: grid;
            grid-auto-rows: var(--knob-sm);
            align-content: start;
            place-items: center;
            gap: 6px;
        }
        .seq-step-row {
            display: flex;
            align-items: center;
            gap: 3px;
        }
        .seq-step-row .knob-container {
            flex-direction: row;
            align-items: center;
            gap: 3px;
        }
        .seq-step-row .knob-label {
            width: 8px;
            text-align: left;
        }
        .seq-controls {
            display: flex;
            justify-content: center;
            gap: 4px;
            padding: 2px 0 8px 0;
        }
        .seq-io {
            display: flex;
            justify-content: space-around;
            padding: 2px 0;
        }
        .seq-io-group {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 1px;
        }
        .seq-io-label {
            font-size: 6px;
            color: #888;
        }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const clockIn = new Float32Array(bufferSize);
        const resetIn = new Float32Array(bufferSize);
        const cvOut = new Float32Array(bufferSize);
        const gateOut = new Float32Array(bufferSize);
        const stepValues = new Float32Array(8);
        const gateValues = new Uint8Array(8);

        let currentStep = 0;
        let lastClockState = false;
        let lastResetState = false;
        let pendulumDirection = 1; // 1 = forward, -1 = backward
        let playsOnCurrentStep = 1;
        let lastDirection = -1;

        return {
            params: {
                // Step CV values (0-1 normalized)
                step1: 0, step2: 0, step3: 0, step4: 0,
                step5: 0, step6: 0, step7: 0, step8: 0,
                // Step gates (0 = off, 1 = on)
                gate1: 1, gate2: 1, gate3: 1, gate4: 1,
                gate5: 1, gate6: 1, gate7: 1, gate8: 1,
                // Global params
                range: 1,      // 0=1V, 1=2V, 2=4V
                length: 8,     // 1-8 steps
                direction: 0   // 0-7 direction modes
            },

            inputs: {
                clock: clockIn,
                reset: resetIn
            },

            outputs: {
                cv: cvOut,
                gate: gateOut
            },

            leds: {
                step1: 1, step2: 0, step3: 0, step4: 0,
                step5: 0, step6: 0, step7: 0, step8: 0
            },

            process() {
                const { range, length, direction } = this.params;
                const rangeIndex = Number.isFinite(range) ? clamp(Math.round(range), 0, 2) : 1;
                const rangeMultiplier = RANGE_MULTIPLIERS[rangeIndex];
                const seqLength = Number.isFinite(length)
                    ? clamp(Math.round(length), 1, 8)
                    : 8;
                const safeDirection = Number.isFinite(direction)
                    ? clamp(Math.round(direction), 0, 7)
                    : 0;

                for (let step = 0; step < 8; step++) {
                    const stepValue = this.params[`step${step + 1}`];
                    const gateValue = this.params[`gate${step + 1}`];
                    stepValues[step] = Number.isFinite(stepValue) ? clamp(stepValue, 0, 1) : 0;
                    gateValues[step] = Number.isFinite(gateValue) && gateValue >= 0.5 ? 1 : 0;
                }

                if (currentStep >= seqLength) {
                    currentStep = seqLength - 1;
                    playsOnCurrentStep = 1;
                }
                if (safeDirection !== lastDirection) {
                    playsOnCurrentStep = 1;
                    pendulumDirection = currentStep >= seqLength - 1 ? -1 : 1;
                    lastDirection = safeDirection;
                }

                for (let i = 0; i < bufferSize; i++) {
                    // Check reset (>3V threshold)
                    const resetActive = Number.isFinite(resetIn[i]) && resetIn[i] >= 3;
                    if (resetActive && !lastResetState) {
                        currentStep = 0;
                        pendulumDirection = 1;
                        playsOnCurrentStep = 1;
                    }
                    lastResetState = resetActive;

                    // Check clock (>3V threshold)
                    const clockActive = Number.isFinite(clockIn[i]) && clockIn[i] >= 3;
                    if (!resetActive && clockActive && !lastClockState) {
                        // Advance based on direction mode
                        this.advanceStep(seqLength, safeDirection);
                    }
                    lastClockState = clockActive;

                    // Output current step CV and gate.
                    // Gate follows the clock pulse so removing the clock closes
                    // downstream envelopes/VCAs instead of latching a step high.
                    const stepCV = stepValues[currentStep];
                    const stepGate = gateValues[currentStep];

                    cvOut[i] = stepCV * rangeMultiplier;
                    gateOut[i] = clockActive && stepGate ? 10 : 0;
                }

                // Update LEDs
                for (let s = 1; s <= 8; s++) {
                    this.leds[`step${s}`] = (s - 1 === currentStep) ? 1 : 0;
                }
            },

            advanceStep(seqLength, direction) {
                if (seqLength <= 1) {
                    currentStep = 0;
                    playsOnCurrentStep = 1;
                    return;
                }

                const dir = clamp(Math.round(direction), 0, 7);
                const repeatsForCurrent = dir === 2 || dir === 3
                    ? 2
                    : dir === 4
                        ? (currentStep === 0 || currentStep === seqLength - 1 ? 2 : 1)
                        : dir === 5
                            ? (currentStep === 0 || currentStep === seqLength - 1 ? 4 : 2)
                            : 1;

                if (playsOnCurrentStep < repeatsForCurrent) {
                    playsOnCurrentStep++;
                    return;
                }
                playsOnCurrentStep = 1;

                switch (dir) {
                    case 0: // up (forward)
                        currentStep = (currentStep + 1) % seqLength;
                        break;

                    case 1: // down (backward)
                        currentStep = (currentStep - 1 + seqLength) % seqLength;
                        break;

                    case 2: // 2x up (forward, each step twice)
                        currentStep = (currentStep + 1) % seqLength;
                        break;

                    case 3: // 2x down (backward, each step twice)
                        currentStep = (currentStep - 1 + seqLength) % seqLength;
                        break;

                    case 4: // pendulum1 (up then down, hitting ends once)
                        currentStep += pendulumDirection;
                        if (currentStep >= seqLength - 1) {
                            currentStep = seqLength - 1;
                            pendulumDirection = -1;
                        } else if (currentStep <= 0) {
                            currentStep = 0;
                            pendulumDirection = 1;
                        }
                        break;

                    case 5: // 2x pendulum1
                        currentStep += pendulumDirection;
                        if (currentStep >= seqLength - 1) {
                            currentStep = seqLength - 1;
                            pendulumDirection = -1;
                        } else if (currentStep <= 0) {
                            currentStep = 0;
                            pendulumDirection = 1;
                        }
                        break;

                    case 6: // pendulum2 (up then down, not hitting ends)
                        currentStep += pendulumDirection;
                        if (currentStep >= seqLength) {
                            currentStep = seqLength - 2;
                            pendulumDirection = -1;
                        } else if (currentStep < 0) {
                            currentStep = 1;
                            pendulumDirection = 1;
                        }
                        break;

                    case 7: // random
                        currentStep = Math.floor(Math.random() * seqLength);
                        break;

                    default:
                        currentStep = (currentStep + 1) % seqLength;
                }
            },

            reset() {
                currentStep = 0;
                lastClockState = false;
                lastResetState = false;
                pendulumDirection = 1;
                playsOnCurrentStep = 1;
                lastDirection = -1;
                clockIn.fill(0);
                resetIn.fill(0);
                cvOut.fill(0);
                gateOut.fill(0);

                // Reset LEDs
                for (let s = 1; s <= 8; s++) {
                    this.leds[`step${s}`] = s === 1 ? 1 : 0;
                }
            },

            getCurrentStep() {
                return currentStep;
            }
        };
    },

    render(container, { instance, toolkit, onParamChange }) {
        const mainContainer = document.createElement('div');
        mainContainer.className = 'seq-container';

        // === Steps area: two columns (knobs | buttons) ===
        const stepsArea = document.createElement('div');
        stepsArea.className = 'seq-steps';

        // Left column: LEDs + Knobs (vertical)
        const knobColumn = document.createElement('div');
        knobColumn.className = 'seq-column';

        // Right column: Gate buttons (vertical)
        const btnColumn = document.createElement('div');
        btnColumn.className = 'seq-column';

        // Create 8 step rows
        for (let i = 1; i <= 8; i++) {
            // LED + Knob
            const stepRow = document.createElement('div');
            stepRow.className = 'seq-step-row';

            const led = toolkit.createLED({ id: `step${i}`, color: 'green' });
            stepRow.appendChild(led);

            const knob = toolkit.createKnob({
                id: `step${i}`,
                label: `${i}`,
                param: `step${i}`,
                value: 0,
                min: 0,
                max: 1,
                step: 0,
                small: true
            });
            stepRow.appendChild(knob);
            knobColumn.appendChild(stepRow);

            // Gate button
            const gateBtn = document.createElement('button');
            gateBtn.className = 'toggle-btn seq-gate-btn active';
            gateBtn.dataset.module = instance.id;
            gateBtn.dataset.param = `gate${i}`;
            gateBtn.title = `G${i}`;
            btnColumn.appendChild(gateBtn);
        }

        stepsArea.appendChild(knobColumn);
        stepsArea.appendChild(btnColumn);
        mainContainer.appendChild(stepsArea);

        // === Control knobs: Len, Rng, Dir ===
        const controls = document.createElement('div');
        controls.className = 'seq-controls';

        controls.appendChild(toolkit.createKnob({
            id: 'length',
            label: 'Len',
            param: 'length',
            value: 8,
            min: 1,
            max: 8,
            step: 1,
            small: true
        }));
        controls.appendChild(toolkit.createKnob({
            id: 'range',
            label: 'Rng',
            param: 'range',
            value: 1,
            min: 0,
            max: 2,
            step: 1,
            small: true
        }));
        controls.appendChild(toolkit.createKnob({
            id: 'direction',
            label: 'Dir',
            param: 'direction',
            value: 0,
            min: 0,
            max: 7,
            step: 1,
            small: true
        }));

        mainContainer.appendChild(controls);

        // === I/O: Inputs and Outputs ===
        const io = document.createElement('div');
        io.className = 'seq-io';

        // Inputs
        const inGroup = document.createElement('div');
        inGroup.className = 'seq-io-group';
        const inLabel = document.createElement('div');
        inLabel.className = 'seq-io-label';
        inLabel.textContent = 'IN';
        inGroup.appendChild(inLabel);
        inGroup.appendChild(toolkit.createJack({ id: 'clock', label: 'Clk', direction: 'input', signal: 'trigger' }));
        inGroup.appendChild(toolkit.createJack({ id: 'reset', label: 'Rst', direction: 'input', signal: 'trigger' }));
        io.appendChild(inGroup);

        // Outputs
        const outGroup = document.createElement('div');
        outGroup.className = 'seq-io-group';
        const outLabel = document.createElement('div');
        outLabel.className = 'seq-io-label';
        outLabel.textContent = 'OUT';
        outGroup.appendChild(outLabel);
        outGroup.appendChild(toolkit.createJack({ id: 'cv', label: 'CV', direction: 'output', signal: 'cv' }));
        outGroup.appendChild(toolkit.createJack({ id: 'gate', label: 'Gate', direction: 'output', signal: 'gate' }));
        io.appendChild(outGroup);

        mainContainer.appendChild(io);
        container.appendChild(mainContainer);
    },

    ui: {
        leds: ['step1', 'step2', 'step3', 'step4', 'step5', 'step6', 'step7', 'step8'],
        knobs: [
            { id: 'step1', label: '1', param: 'step1', min: 0, max: 1, default: 0 },
            { id: 'step2', label: '2', param: 'step2', min: 0, max: 1, default: 0 },
            { id: 'step3', label: '3', param: 'step3', min: 0, max: 1, default: 0 },
            { id: 'step4', label: '4', param: 'step4', min: 0, max: 1, default: 0 },
            { id: 'step5', label: '5', param: 'step5', min: 0, max: 1, default: 0 },
            { id: 'step6', label: '6', param: 'step6', min: 0, max: 1, default: 0 },
            { id: 'step7', label: '7', param: 'step7', min: 0, max: 1, default: 0 },
            { id: 'step8', label: '8', param: 'step8', min: 0, max: 1, default: 0 },
            { id: 'length', label: 'Len', param: 'length', min: 1, max: 8, default: 8, step: 1 },
            { id: 'range', label: 'Rng', param: 'range', min: 0, max: 2, default: 1, step: 1 },
            { id: 'direction', label: 'Dir', param: 'direction', min: 0, max: 7, default: 0, step: 1 }
        ],
        switches: [],
        buttons: [
            { id: 'gate1', label: 'G1', param: 'gate1', default: 1 },
            { id: 'gate2', label: 'G2', param: 'gate2', default: 1 },
            { id: 'gate3', label: 'G3', param: 'gate3', default: 1 },
            { id: 'gate4', label: 'G4', param: 'gate4', default: 1 },
            { id: 'gate5', label: 'G5', param: 'gate5', default: 1 },
            { id: 'gate6', label: 'G6', param: 'gate6', default: 1 },
            { id: 'gate7', label: 'G7', param: 'gate7', default: 1 },
            { id: 'gate8', label: 'G8', param: 'gate8', default: 1 }
        ],
        inputs: [
            { id: 'clock', label: 'Clk', port: 'clock', signal: 'trigger', voltage: { min: 0, max: 10, normal: 0 } },
            { id: 'reset', label: 'Rst', port: 'reset', signal: 'trigger', voltage: { min: 0, max: 10, normal: 0 } }
        ],
        outputs: [
            { id: 'cv', label: 'CV', port: 'cv', signal: 'cv', voltage: { min: 0, max: 4 } },
            { id: 'gate', label: 'Gate', port: 'gate', signal: 'gate', voltage: { min: 0, max: 10 } }
        ]
    }
};
