/**
 * PHASER - Phaser Effect
 *
 * Creates sweeping notches using cascaded allpass filters with LFO modulation.
 * Classic phasing sound with adjustable rate, depth, and feedback.
 *
 * Features:
 * - Rate knob (LFO speed)
 * - Depth knob (sweep range)
 * - Feedback knob (resonance)
 * - Mix knob (dry/wet balance)
 * - Stereo inputs/outputs
 * - LFO LED indicator
 */

import { softLimitVoltage } from '../../utils/voltage.js';

// Number of allpass stages (more stages = more notches)
const NUM_STAGES = 6;

function finite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}

function quiet(value) {
    return Math.abs(value) < 1e-24 ? 0 : value;
}

export default {
    id: 'phaser',
    name: 'PHASER',
    hp: 4,
    color: 'module-color-ten',
    category: 'effect',

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const outL = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);
        const ownInL = new Float32Array(bufferSize);
        const ownInR = new Float32Array(bufferSize);
        let rightInputConnected = false;

        // Allpass filter states for L and R channels
        const allpassStatesL = [];
        const allpassStatesR = [];
        for (let i = 0; i < NUM_STAGES; i++) {
            allpassStatesL.push({ x1: 0, y1: 0 });
            allpassStatesR.push({ x1: 0, y1: 0 });
        }

        // Feedback state
        let feedbackL = 0;
        let feedbackR = 0;

        // LFO state
        let lfoPhase = 0;

        // Frequency range for sweep (Hz)
        const MIN_FREQ = 200;
        const MAX_FREQ = 4000;

        return {
            params: {
                rate: 0.3,      // 0-1 (maps to 0.1-5 Hz)
                depth: 0.7,     // 0-1 (sweep range)
                feedback: 0.5,  // 0-1 (resonance)
                mix: 0.5        // 0-1 (dry/wet)
            },

            inputs: {
                inL: ownInL,
                inR: ownInR
            },

            outputs: {
                outL,
                outR
            },

            leds: {
                lfo: 0
            },

            process() {
                const rate = Math.max(0, Math.min(1, finite(this.params.rate, 0.3)));
                const depth = Math.max(0, Math.min(1, finite(this.params.depth, 0.7)));
                const feedback = Math.max(0, Math.min(1, finite(this.params.feedback, 0.5)));
                const mix = Math.max(0, Math.min(1, finite(this.params.mix, 0.5)));
                const inL = this.inputs.inL;
                const inR = this.inputs.inR;
                if (!Number.isFinite(lfoPhase)) lfoPhase = 0;
                if (!Number.isFinite(feedbackL)) feedbackL = 0;
                if (!Number.isFinite(feedbackR)) feedbackR = 0;

                // Map rate to Hz (0.1-5 Hz)
                const lfoFreq = 0.1 + rate * 4.9;
                const phaseIncrement = (2 * Math.PI * lfoFreq) / sampleRate;

                // Map feedback (limit to prevent instability)
                const fb = feedback * 0.9;

                for (let i = 0; i < bufferSize; i++) {
                    const inputL = finite(inL[i]);
                    const inputR = rightInputConnected ? finite(inR[i]) : inputL;

                    // Calculate LFO (0 to 1 range)
                    const lfoValue = (Math.sin(lfoPhase) + 1) / 2;

                    // Calculate allpass coefficient based on LFO
                    // Exponential frequency sweep
                    const freqRatio = Math.pow(MAX_FREQ / MIN_FREQ, lfoValue * depth);
                    const freq = MIN_FREQ * freqRatio;

                    // First-order allpass coefficient
                    const tanVal = Math.tan(Math.PI * freq / sampleRate);
                    const coef = (tanVal - 1) / (tanVal + 1);

                    // Input with feedback
                    let wetL = inputL + feedbackL * fb;
                    let wetR = inputR + feedbackR * fb;

                    // Process through allpass chain
                    for (let s = 0; s < NUM_STAGES; s++) {
                        wetL = processAllpass(wetL, allpassStatesL[s], coef);
                        wetR = processAllpass(wetR, allpassStatesR[s], coef);
                    }

                    // Store feedback
                    feedbackL = quiet(softLimitVoltage(wetL, 5));
                    feedbackR = quiet(softLimitVoltage(wetR, 5));

                    // Mix dry and wet
                    outL[i] = softLimitVoltage(inputL * (1 - mix) + wetL * mix, 5);
                    outR[i] = softLimitVoltage(inputR * (1 - mix) + wetR * mix, 5);

                    // Advance LFO phase
                    lfoPhase += phaseIncrement;
                    if (lfoPhase >= 2 * Math.PI) {
                        lfoPhase -= 2 * Math.PI;
                    }
                }

                // Update LED
                this.leds.lfo = (Math.sin(lfoPhase) + 1) / 2;
            },

            onInputConnected(port) {
                if (port === 'inR') rightInputConnected = true;
            },

            onInputDisconnected(port) {
                if (port === 'inR') rightInputConnected = false;
            },

            reset() {
                for (let i = 0; i < NUM_STAGES; i++) {
                    allpassStatesL[i].x1 = 0;
                    allpassStatesL[i].y1 = 0;
                    allpassStatesR[i].x1 = 0;
                    allpassStatesR[i].y1 = 0;
                }
                feedbackL = 0;
                feedbackR = 0;
                lfoPhase = 0;
                ownInL.fill(0);
                ownInR.fill(0);
                outL.fill(0);
                outR.fill(0);
                this.leds.lfo = 0;
            }
        };

        // First-order allpass filter
        function processAllpass(x, state, coef) {
            const sx = Number.isFinite(x) ? x : 0;
            const prevX = Number.isFinite(state.x1) ? state.x1 : 0;
            const prevY = Number.isFinite(state.y1) ? state.y1 : 0;
            const y = quiet(coef * sx + prevX - coef * prevY);
            state.x1 = quiet(sx);
            state.y1 = Number.isFinite(y) ? y : 0;
            return state.y1;
        }
    },

    ui: {
        leds: ['lfo'],
        knobs: [
            { id: 'rate', label: 'Rate', param: 'rate', min: 0, max: 1, default: 0.3 },
            { id: 'depth', label: 'Depth', param: 'depth', min: 0, max: 1, default: 0.7 },
            { id: 'feedback', label: 'Fdbk', param: 'feedback', min: 0, max: 1, default: 0.5 },
            { id: 'mix', label: 'Mix', param: 'mix', min: 0, max: 1, default: 0.5 }
        ],
        switches: [],
        inputs: [
            { id: 'inL', label: 'In L', port: 'inL', signal: 'audio' },
            { id: 'inR', label: 'In R', port: 'inR', signal: 'audio' }
        ],
        outputs: [
            { id: 'outL', label: 'Out L', port: 'outL', signal: 'audio' },
            { id: 'outR', label: 'Out R', port: 'outR', signal: 'audio' }
        ]
    }
};
