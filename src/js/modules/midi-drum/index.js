/**
 * MIDI-DRUM - MIDI Drum Pad to Trigger Converter
 *
 * Converts MIDI note messages to trigger outputs for drum modules.
 * Standard GM drum mapping with 8 trigger outputs:
 * - Pad 1: Kick (C1/36)
 * - Pad 2: Snare (D1/38)
 * - Pad 3: Closed Hat (F#1/42)
 * - Pad 4: Open Hat (A#1/46)
 * - Pad 5: Low Tom (F1/41)
 * - Pad 6: Mid Tom (B1/47)
 * - Pad 7: Clap (D#1/39)
 * - Pad 8: Ride (D#2/51)
 *
 * Features:
 * - Velocity output for dynamics
 * - Channel select
 * - Configurable note assignments
 */

import { clamp } from '../../utils/math.js';

// Default GM drum mapping
const DEFAULT_NOTES = [36, 38, 42, 46, 41, 47, 39, 51];
const NOTE_PARAMS = ['note1', 'note2', 'note3', 'note4', 'note5', 'note6', 'note7', 'note8'];
const PAD_LEDS = ['pad1', 'pad2', 'pad3', 'pad4', 'pad5', 'pad6', 'pad7', 'pad8'];

export default {
    id: 'midi-drum',
    name: 'MIDI-DRUM',
    hp: 4,
    color: 'module-color-eleven',
    category: 'midi',

    css: `
        .module.module-type-midi-drum .module-content { gap: 2px; }
        .module-type-midi-drum .jack-row:has(> .led) { column-gap: 2px; }
        .module-type-midi-drum .knob { width: 28px; height: 28px; }
        .module-type-midi-drum .jack { width: 20px; height: 20px; }
        .module-type-midi-drum .jack-row:has(.knob) {
            display: grid; grid-template-columns: repeat(2, 28px); gap: 5px;
        }
        .module-type-midi-drum .jack-row:has(.knob) > :nth-child(even) { transform: translateY(19px); }
        .module-type-midi-drum .jack-container:nth-child(3n+2) { transform: translateY(19px); }
        .module-type-midi-drum .socket-split { justify-content: center; }
        .module-type-midi-drum .socket-grid { width: 68px; grid-auto-rows: 39px; gap: 0 4px; align-items: start; padding-bottom: 10px; }
        .module-type-midi-drum .socket-grid .jack-container { width: 20px; }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512, services = {} } = {}) {
        const midiManager = services.midiManager || null;
        // Trigger outputs (8 pads)
        const trig1 = new Float32Array(bufferSize);
        const trig2 = new Float32Array(bufferSize);
        const trig3 = new Float32Array(bufferSize);
        const trig4 = new Float32Array(bufferSize);
        const trig5 = new Float32Array(bufferSize);
        const trig6 = new Float32Array(bufferSize);
        const trig7 = new Float32Array(bufferSize);
        const trig8 = new Float32Array(bufferSize);
        const velocity = new Float32Array(bufferSize);

        const trigOutputs = [trig1, trig2, trig3, trig4, trig5, trig6, trig7, trig8];

        // LED states (one per pad)
        const leds = {
            pad1: 0, pad2: 0, pad3: 0, pad4: 0,
            pad5: 0, pad6: 0, pad7: 0, pad8: 0
        };

        // Trigger state (samples remaining for each trigger pulse)
        const triggerSamples = new Int32Array(8);
        const velocities = new Float64Array(8);
        const noteAssignments = new Int16Array(8);

        // Trigger pulse length (~5ms)
        const TRIGGER_LENGTH = Math.max(1, Math.floor(sampleRate * 0.005));

        // LED decay
        const ledDecay = Math.exp(-1 / (sampleRate * 0.08) * bufferSize);

        return {
            params: {
                channel: 0,    // MIDI channel (0-15, 0 = omni/all)
                // Note assignments for each pad
                note1: 36, note2: 38, note3: 42, note4: 46,
                note5: 41, note6: 47, note7: 39, note8: 51
            },
            inputs: {},
            outputs: {
                trig1, trig2, trig3, trig4, trig5, trig6, trig7, trig8,
                velocity
            },
            leds,

            process() {
                if (!midiManager) {
                    // No MIDI - clear outputs
                    for (let p = 0; p < 8; p++) {
                        trigOutputs[p].fill(0);
                    }
                    velocity.fill(0);
                    return;
                }

                const channelParam = Number.isFinite(this.params.channel)
                    ? Math.floor(clamp(this.params.channel, 0, 16))
                    : 0;
                for (let index = 0; index < 8; index++) {
                    const value = this.params[NOTE_PARAMS[index]];
                    noteAssignments[index] = Number.isFinite(value)
                        ? Math.floor(clamp(value, 0, 127))
                        : DEFAULT_NOTES[index];
                }

                // Get note events from MIDI manager
                const events = channelParam === 0
                    ? midiManager.getNoteEvents()
                    : midiManager.getNoteEvents(channelParam - 1);
                let eventIndex = 0;

                // Fill output buffers
                for (let i = 0; i < bufferSize; i++) {
                    while (eventIndex < events.length && events[eventIndex].sampleOffset <= i) {
                        const event = events[eventIndex++];
                        if (event.type === 'noteOn') {
                            const note = Number.isFinite(event.note)
                                ? Math.floor(clamp(event.note, 0, 127))
                                : -1;
                            const velocityValue = Number.isFinite(event.velocity)
                                ? clamp(event.velocity, 0, 127) / 127
                                : 0;
                            for (let padIndex = 0; padIndex < 8; padIndex++) {
                                if (noteAssignments[padIndex] !== note) continue;
                                triggerSamples[padIndex] = TRIGGER_LENGTH;
                                velocities[padIndex] = velocityValue;
                                leds[PAD_LEDS[padIndex]] = 1;
                            }
                        }
                    }

                    // Find the highest velocity for combined output
                    let maxVel = 0;

                    for (let p = 0; p < 8; p++) {
                        if (triggerSamples[p] > 0) {
                            trigOutputs[p][i] = 10;  // 10V trigger
                            triggerSamples[p]--;
                            maxVel = Math.max(maxVel, velocities[p]);
                        } else {
                            trigOutputs[p][i] = 0;
                        }
                    }

                    // Velocity output (0-10V based on last triggered pad)
                    velocity[i] = maxVel * 10;
                }

                // Decay LEDs
                for (let p = 0; p < 8; p++) {
                    const key = PAD_LEDS[p];
                    leds[key] *= ledDecay;
                    if (leds[key] < 0.01) leds[key] = 0;
                }
            },

            reset() {
                for (let p = 0; p < 8; p++) {
                    trigOutputs[p].fill(0);
                    triggerSamples[p] = 0;
                    velocities[p] = 0;
                    leds[PAD_LEDS[p]] = 0;
                }
                velocity.fill(0);
            }
        };
    },

    ui: {
        socketLayout: {
            columns: [{ columns: 3, ports: ['trig1', 'trig2', 'trig3', 'trig4', 'trig5', 'trig6', 'trig7', 'trig8', 'velocity'] }]
        },
        leds: ['pad1', 'pad2', 'pad3', 'pad4', 'pad5', 'pad6', 'pad7', 'pad8'],
        knobs: [
            { id: 'channel', label: 'Chan', param: 'channel', min: 0, max: 16, default: 0, step: 1 },
            { id: 'note1', label: 'N1', param: 'note1', min: 0, max: 127, default: 36, step: 1 },
            { id: 'note2', label: 'N2', param: 'note2', min: 0, max: 127, default: 38, step: 1 },
            { id: 'note3', label: 'N3', param: 'note3', min: 0, max: 127, default: 42, step: 1 },
            { id: 'note4', label: 'N4', param: 'note4', min: 0, max: 127, default: 46, step: 1 },
            { id: 'note5', label: 'N5', param: 'note5', min: 0, max: 127, default: 41, step: 1 },
            { id: 'note6', label: 'N6', param: 'note6', min: 0, max: 127, default: 47, step: 1 },
            { id: 'note7', label: 'N7', param: 'note7', min: 0, max: 127, default: 39, step: 1 },
            { id: 'note8', label: 'N8', param: 'note8', min: 0, max: 127, default: 51, step: 1 }
        ],
        inputs: [],
        outputs: [
            { id: 'trig1', label: 'Kick', port: 'trig1', signal: 'trigger' },
            { id: 'trig2', label: 'Snr', port: 'trig2', signal: 'trigger' },
            { id: 'trig3', label: 'CHat', port: 'trig3', signal: 'trigger' },
            { id: 'trig4', label: 'OHat', port: 'trig4', signal: 'trigger' },
            { id: 'trig5', label: 'LTom', port: 'trig5', signal: 'trigger' },
            { id: 'trig6', label: 'MTom', port: 'trig6', signal: 'trigger' },
            { id: 'trig7', label: 'Clap', port: 'trig7', signal: 'trigger' },
            { id: 'trig8', label: 'Ride', port: 'trig8', signal: 'trigger' },
            { id: 'velocity', label: 'Vel', port: 'velocity', signal: 'cv', voltage: { min: 0, max: 10 } }
        ]
    }
};
