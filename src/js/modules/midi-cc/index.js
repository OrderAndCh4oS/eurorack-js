/**
 * MIDI-CC - MIDI CC to CV Converter
 *
 * Converts 4 MIDI CC messages to CV outputs.
 * Inspired by Expert Sleepers FH-2 CC mapping.
 *
 * Outputs:
 * - CV 1-4: 0-10V (mapped from CC 0-127)
 *
 * Features:
 * - Channel selection (1-16)
 * - Configurable CC number per output (0-127)
 * - Smooth slew for value changes
 */

export default {
    id: 'midi-cc',
    name: 'MIDI-CC',
    hp: 3,
    color: 'module-color-eleven',
    category: 'midi',

    css: `
        .module.module-type-midi-cc .module-content { gap: 2px; }
        .module-type-midi-cc .jack-row:has(.knob) { row-gap: 5px; }
        .module-type-midi-cc > .module-label { letter-spacing: 0; }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512, services = {} } = {}) {
        const midi = services.midiManager || null;
        const cv1 = new Float32Array(bufferSize);
        const cv2 = new Float32Array(bufferSize);
        const cv3 = new Float32Array(bufferSize);
        const cv4 = new Float32Array(bufferSize);

        // Current smoothed values
        let current1 = 0;
        let current2 = 0;
        let current3 = 0;
        let current4 = 0;

        // Slew coefficient (for smoothing)
        const slewCoeff = 1 - Math.exp(-1 / (0.005 * sampleRate)); // 5ms slew

        return {
            params: {
                channel: 0,     // MIDI channel 0-15
                cc1: 1,         // CC number for output 1 (default: mod wheel)
                cc2: 7,         // CC number for output 2 (default: volume)
                cc3: 74,        // CC number for output 3 (default: brightness/cutoff)
                cc4: 71         // CC number for output 4 (default: resonance)
            },

            inputs: {},

            outputs: {
                cv1, cv2, cv3, cv4
            },

            leds: {
                active: 0
            },

            process() {
                const channel = Number.isFinite(this.params.channel)
                    ? Math.max(0, Math.min(15, Math.floor(this.params.channel)))
                    : 0;
                const defaults = [1, 7, 74, 71];
                const ccNums = ['cc1', 'cc2', 'cc3', 'cc4'].map((param, index) => (
                    Number.isFinite(this.params[param])
                        ? Math.max(0, Math.min(127, Math.floor(this.params[param])))
                        : defaults[index]
                ));

                if (!midi) {
                    cv1.fill(0); cv2.fill(0); cv3.fill(0); cv4.fill(0);
                    return;
                }

                // Get target values from CC
                const targets = ccNums.map(cc => {
                    const raw = midi.getCCValue(channel, cc);
                    const value = Number.isFinite(raw) ? Math.max(0, Math.min(127, raw)) : 0;
                    return value / 127 * 10;
                });
                const currents = [current1, current2, current3, current4];
                const outputs = [cv1, cv2, cv3, cv4];

                // Fill buffers with slewed values
                for (let i = 0; i < bufferSize; i++) {
                    for (let c = 0; c < 4; c++) {
                        currents[c] += (targets[c] - currents[c]) * slewCoeff;
                        outputs[c][i] = currents[c];
                    }
                }

                // Store back
                current1 = currents[0];
                current2 = currents[1];
                current3 = currents[2];
                current4 = currents[3];

                // LED shows activity (any CC above 0)
                this.leds.active = targets.some(t => t > 0.1) ? 1 : 0;
            },

            reset() {
                current1 = current2 = current3 = current4 = 0;
                cv1.fill(0); cv2.fill(0); cv3.fill(0); cv4.fill(0);
                this.leds.active = 0;
            }
        };
    },

    ui: {
        socketLayout: {
            className: 'socket-stagger-pairs',
            columns: [{ columns: 2, ports: ['cv1', 'cv2', 'cv3', 'cv4'] }]
        },
        leds: ['active'],
        knobs: [
            { id: 'channel', label: 'Chan', param: 'channel', min: 0, max: 15, default: 0, step: 1 },
            { id: 'cc1', label: 'CC1', param: 'cc1', min: 0, max: 127, default: 1, step: 1 },
            { id: 'cc2', label: 'CC2', param: 'cc2', min: 0, max: 127, default: 7, step: 1 },
            { id: 'cc3', label: 'CC3', param: 'cc3', min: 0, max: 127, default: 74, step: 1 },
            { id: 'cc4', label: 'CC4', param: 'cc4', min: 0, max: 127, default: 71, step: 1 }
        ],
        switches: [],
        inputs: [],
        outputs: [
            { id: 'cv1', label: 'CV1', port: 'cv1', signal: 'cv', voltage: { min: 0, max: 10 } },
            { id: 'cv2', label: 'CV2', port: 'cv2', signal: 'cv', voltage: { min: 0, max: 10 } },
            { id: 'cv3', label: 'CV3', port: 'cv3', signal: 'cv', voltage: { min: 0, max: 10 } },
            { id: 'cv4', label: 'CV4', port: 'cv4', signal: 'cv', voltage: { min: 0, max: 10 } }
        ]
    }
};
