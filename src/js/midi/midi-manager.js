/**
 * MIDI Manager - Handle Web MIDI API and MIDI Learn functionality
 *
 * Manages MIDI device connections, CC message parsing, and knob mappings.
 * Also provides MIDI event queues for MIDI-CV modules.
 *
 * Mappings are stored as: { "channel:cc": { moduleId, paramId, min, max } }
 */

import { MidiNoteOutput } from './note-output.js';

export function mappedControlValue({ min, max }, ccValue) {
    return ccValue === 127 ? max : min + (ccValue / 127) * (max - min);
}

const MAX_BUFFERED_MIDI_EVENTS = 1024;
const MAX_ACTIVE_NOTE_COUNT = 16;

export function createMidiManager({ bufferEvents = true } = {}) {
    // State
    let midiAccess = null;
    let initPromise = null;
    let accessState = 'idle';
    let isConnected = false;
    let inputId = '';
    const listeners = new Map();
    const noteOutput = new MidiNoteOutput();
    let mappings = {};  // { "0:74": { moduleId: "vco1", paramId: "coarse", min: 0, max: 1 } }
    let learnMode = false;
    let learningKnob = null;  // { element, moduleId, paramId, min, max }
    let onMidiLearnComplete = null;  // Callback when CC is captured
    let onMidiMessage = null;  // Callback for CC value changes
    let onRawMidiMessage = null;
    let onConnectionChange = null;  // Callback for device connect/disconnect

    // Event queues for MIDI modules (per channel)
    const noteEvents = [];      // { type: 'noteOn'|'noteOff', channel, note, velocity }
    const ccValues = {};        // { "channel:cc": value 0-127 }
    const pitchBend = {};       // { channel: value -8192 to 8191 }
    const modWheel = {};        // { channel: value 0-127 }
    const clockEvents = [];     // { type: 'clock'|'start'|'stop'|'continue' }
    const pushBounded = (queue, item) => {
        if (queue.length >= MAX_BUFFERED_MIDI_EVENTS) queue.shift();
        queue.push(item);
    };

    /**
     * Initialize MIDI access
     * @returns {Promise<boolean>} Success status
     */
    async function init() {
        if (accessState === 'ready') return true;
        if (initPromise) return initPromise;
        if (!navigator.requestMIDIAccess) {
            console.warn('Web MIDI API not supported in this browser');
            accessState = 'unsupported';
            return false;
        }

        initPromise = (async () => {
            try {
                accessState = 'requesting';
                midiAccess = await navigator.requestMIDIAccess();
                accessState = 'ready';

                // Set up device listeners
                midiAccess.onstatechange = connectToDevices;

                // Connect to existing devices
                connectToDevices();

                return true;
            } catch (err) {
                console.error('MIDI initialization failed', { name: err?.name || 'Error' });
                accessState = 'unavailable';
                return false;
            } finally {
                initPromise = null;
            }
        })();
        return initPromise;
    }

    /**
     * Reconcile routes on permission, selection and hot-plug changes.
     */
    function connectToDevices() {
        if (!midiAccess) return;

        const output = noteOutput.port;
        if (output && (output.state === 'disconnected' || midiAccess.outputs?.get(output.id) !== output)) {
            noteOutput.setPort(null);
        }
        const inputs = new Set();
        for (const [id, input] of midiAccess.inputs) {
            if (input.state === 'disconnected' || (inputId && id !== inputId)) continue;
            // Virtual bus input and output IDs can differ. All-input mode excludes the selected return bus.
            const dest = noteOutput.port;
            if (!inputId && dest && (id === dest.id || (input.name && input.name === dest.name && input.manufacturer === dest.manufacturer))) continue;
            inputs.add(input);
        }
        for (const [input, state] of listeners) {
            if (inputs.has(input)) continue;
            input.onmidimessage = null;
            listeners.delete(input);
            for (const [key, count] of state.notes) {
                const data = [0x80 | (key >> 7), key & 127, 0];
                for (let i = 0; i < count; i++) handleMidiMessage({ data });
            }
            if (state.running) handleMidiMessage({ data: [0xfc] });
        }
        for (const input of inputs) {
            if (listeners.has(input)) continue;
            const state = { notes: new Map(), running: false };
            listeners.set(input, state);
            input.onmidimessage = event => handleMidiMessage(event, state, input.name);
        }
        isConnected = listeners.size > 0;
        onConnectionChange?.(isConnected, getDeviceNames());
    }

    function ports(collection) {
        return Array.from(collection || []).filter(([, port]) => port.state !== 'disconnected')
            .map(([id, port]) => ({ id, name: port.name || id }));
    }

    /**
     * Get names of connected MIDI devices
     * @returns {string[]} Device names
     */
    function getDeviceNames() {
        return Array.from(listeners.keys(), input => input.name || input.id || 'Unnamed input');
    }

    /**
     * Handle incoming MIDI messages
     * @param {MIDIMessageEvent} event
     */
    function handleMidiMessage(event, inputState, inputName) {
        onRawMidiMessage?.(event.data, event.timeStamp ?? event.receivedTime, inputName);
        const [status, data1, data2] = event.data;
        const messageType = status & 0xF0;
        const channel = status & 0x0F;

        // Note Off (0x80) or Note On with velocity 0
        if (messageType === 0x80 || (messageType === 0x90 && data2 === 0)) {
            if (inputState) {
                const key = channel * 128 + data1;
                const count = inputState.notes.get(key) || 0;
                if (count > 1) inputState.notes.set(key, count - 1);
                else inputState.notes.delete(key);
            }
            if (bufferEvents) pushBounded(noteEvents, {
                type: 'noteOff',
                channel,
                note: data1,
                velocity: 0
            });
        }
        // Note On (0x90)
        else if (messageType === 0x90) {
            if (inputState) {
                const key = channel * 128 + data1;
                inputState.notes.set(key, Math.min(MAX_ACTIVE_NOTE_COUNT, (inputState.notes.get(key) || 0) + 1));
            }
            if (bufferEvents) pushBounded(noteEvents, {
                type: 'noteOn',
                channel,
                note: data1,
                velocity: data2
            });
        }
        // Control Change (0xB0)
        else if (messageType === 0xB0) {
            const cc = data1;
            const value = data2;
            rememberCC(channel, cc, value);

            // If in learn mode and waiting for CC
            if (learnMode && learningKnob) {
                captureMapping(channel, cc);
                return;
            }

            // Apply to mapped knobs
            const mapping = mappings[`${channel}:${cc}`];
            if (mapping) onMidiMessage?.({ moduleId: mapping.moduleId, paramId: mapping.paramId,
                value: mappedControlValue(mapping, value), rawValue: value / 127 });
        }
        // Pitch Bend (0xE0)
        else if (messageType === 0xE0) {
            // 14-bit value: LSB (data1) + MSB (data2)
            const bendValue = (data2 << 7) | data1;
            pitchBend[channel] = bendValue - 8192;  // Center at 0
        }
        // System Real-Time messages (no channel)
        else if (status === 0xF8) {
            // MIDI Clock tick (24 per quarter note)
            if (bufferEvents) pushBounded(clockEvents, { type: 'clock' });
        }
        else if (status === 0xFA) {
            // Start
            if (inputState) inputState.running = true;
            if (bufferEvents) pushBounded(clockEvents, { type: 'start' });
        }
        else if (status === 0xFB) {
            // Continue
            if (inputState) inputState.running = true;
            if (bufferEvents) pushBounded(clockEvents, { type: 'continue' });
        }
        else if (status === 0xFC) {
            // Stop
            if (inputState) inputState.running = false;
            if (bufferEvents) pushBounded(clockEvents, { type: 'stop' });
        }
    }

    function rememberCC(channel, cc, value) {
        ccValues[`${channel}:${cc}`] = value;
        if (cc === 1) modWheel[channel] = value;
    }

    function assignMapping(channel, cc, { moduleId, paramId, min, max }) {
        for (const [key, mapping] of Object.entries(mappings)) {
            if (mapping?.moduleId === moduleId && mapping.paramId === paramId) delete mappings[key];
        }
        const key = `${channel}:${cc}`;
        mappings[key] = { moduleId, paramId, min, max };
        return key;
    }

    function captureMapping(channel, cc) {
        const key = assignMapping(channel, cc, learningKnob);
        const capturedKnob = learningKnob;
        learningKnob = null;
        onMidiLearnComplete?.(key, capturedKnob);
    }

    return {
        // Initialization
        init,

        // State getters
        get isSupported() { return accessState === 'ready'; },
        get accessState() { return accessState; },
        get inputId() { return inputId; },
        get outputId() { return noteOutput.port?.id || ''; },
        getInputs: () => ports(midiAccess?.inputs),
        getOutputs: () => ports(midiAccess?.outputs),
        setInput(id) {
            inputId = id;
            connectToDevices();
        },
        setOutput(id) {
            noteOutput.setPort(midiAccess?.outputs?.get(id) || null);
            connectToDevices();
        },
        sendNotes: (owner, messages, context) => noteOutput.sendNotes(owner, messages, context),
        releaseNotes: owner => owner === undefined ? noteOutput.releaseAll() : noteOutput.release(owner),
        get isConnected() { return isConnected; },
        get isLearnMode() { return learnMode; },
        get isLearning() { return learningKnob !== null; },
        get learningModuleId() { return learningKnob?.moduleId || null; },
        getDeviceNames,

        // Learn mode
        setLearnMode(enabled) {
            learnMode = enabled;
            if (!enabled) learningKnob = null;
        },

        startLearning(knobInfo) {
            // knobInfo: { element, moduleId, paramId, min, max }
            if (!learnMode) return;
            learningKnob = knobInfo;
        },

        cancelLearning() {
            learningKnob = null;
        },

        // Mapping management
        assignMapping,
        getMappings() {
            return { ...mappings };
        },

        setMappings(newMappings) {
            mappings = { ...newMappings };
        },

        clearMappings() {
            mappings = {};
        },

        removeMapping(key) {
            delete mappings[key];
        },

        getMappingForKnob(moduleId, paramId) {
            return Object.entries(mappings).find(
                ([key, m]) => m.moduleId === moduleId && m.paramId === paramId
            );
        },

        // Callbacks
        setOnMidiLearnComplete(callback) { onMidiLearnComplete = callback; },
        setOnMidiMessage(callback) { onMidiMessage = callback; },
        setOnRawMidiMessage(callback) { onRawMidiMessage = callback; },
        setOnConnectionChange(callback) { onConnectionChange = callback; },

        // === MIDI Module API ===

        // Performance gestures move mapped panel controls at native precision.
        // Deliver their corresponding 7-bit input to MIDI modules, keeping hardware Learn independent.
        receivePerformanceCC(channel, cc, value) {
            rememberCC(channel, cc, value);
            onRawMidiMessage?.([0xb0 | channel, cc, value], performance.now(), 'Agent');
        },

        /**
         * Get and clear all note events (for MIDI-CV modules)
         * @param {number} [channel] - Optional channel filter (0-15)
         * @returns {Array} Note events
         */
        consumeNoteEvents(channel = null) {
            if (channel === null) {
                const events = [...noteEvents];
                noteEvents.length = 0;
                return events;
            }
            const filtered = noteEvents.filter(e => e.channel === channel);
            for (let i = noteEvents.length - 1; i >= 0; i--) {
                if (noteEvents[i].channel === channel) {
                    noteEvents.splice(i, 1);
                }
            }
            return filtered;
        },

        /**
         * Get current CC value
         * @param {number} channel - MIDI channel (0-15)
         * @param {number} cc - CC number (0-127)
         * @returns {number} CC value (0-127), or 0 if not set
         */
        getCCValue(channel, cc) {
            return ccValues[`${channel}:${cc}`] || 0;
        },

        /**
         * Get current pitch bend value
         * @param {number} channel - MIDI channel (0-15)
         * @returns {number} Pitch bend (-8192 to 8191), 0 = center
         */
        getPitchBend(channel) {
            return pitchBend[channel] || 0;
        },

        /**
         * Get current mod wheel value
         * @param {number} channel - MIDI channel (0-15)
         * @returns {number} Mod wheel value (0-127)
         */
        getModWheel(channel) {
            return modWheel[channel] || 0;
        },

        /**
         * Get and clear clock events (for MIDI-CLK module)
         * @returns {Array} Clock events
         */
        consumeClockEvents() {
            const events = [...clockEvents];
            clockEvents.length = 0;
            return events;
        },

        /**
         * Peek at note events without consuming (for debugging)
         * @returns {Array} Note events
         */
        peekNoteEvents() {
            return [...noteEvents];
        },

        dispose() {
            if (midiAccess) midiAccess.onstatechange = null;
            for (const input of listeners.keys()) input.onmidimessage = null;
            listeners.clear();
            noteOutput.setPort(null);
            isConnected = false;
            learnMode = false;
            learningKnob = null;
            noteEvents.length = 0;
            clockEvents.length = 0;
        }
    };
}
