/**
 * HAT - Hi-Hat Cymbal Synthesizer
 *
 * Based on 2hp Hat module specifications.
 * - 6 oscillators + noise generator + filters for metallic cymbal sounds
 * - Decay: controls length of both open and closed hats
 * - Sizzle: affects oscillator and filter frequencies
 * - Blend: mixes between metallic and robotic sounds
 * - Separate triggers for Open and Closed (closed chokes open)
 *
 * Synthesis: Multiple square wave oscillators at non-harmonic ratios + filtered noise
 */

import { polyBlep } from '../../utils/oscillator.js';
import { clamp } from '../../utils/math.js';

const finiteOr = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const INITIAL_NOISE_STATE = 12345;

export default {
    id: 'hat',
    name: 'HAT',
    hp: 3,
    color: 'module-color-five',
    category: 'voice',
    insertionDefaults: { model: 1 },

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const leds = { active: 0 };

        // 6 oscillator phases (metallic/cymbal sound)
        const oscPhases = [0, 0, 0, 0, 0, 0];

        // Base frequencies for the 6 oscillators (non-harmonic ratios for metallic sound)
        const baseFreqs = [205, 295, 370, 523, 620, 840];
        const phaseIncrements = new Float64Array(baseFreqs.length);

        // Envelope state
        let ampEnv = 0;
        let attackEnvelope = 0;
        let airState = 0;
        const airTracking = 1 - Math.exp(-2 * Math.PI * 7500 / sampleRate);
        let attackRate = 0;

        let velocity = 1;
        let hitModel = null;

        // Trigger detection
        let lastTrigOpen = 0;
        let lastTrigClosed = 0;

        // Noise state
        let noiseState = INITIAL_NOISE_STATE;

        // Filter states (bandpass for metallic character)
        let bpState1 = 0;
        let bpState2 = 0;
        let previousInput = 0;
        let twoSamplesAgo = 0;

        // LED decay
        const ledDecay = Math.exp(-1 / (sampleRate * 0.1) * bufferSize);

        // Envelope rate
        let decayRate = 0;

        return {
            params: {
                model: 0,
                decay: 0.5,   // Overall decay time (0-1)
                sizzle: 0.5,  // Affects oscillator/filter frequencies (0-1)
                blend: 0.5    // Mix between metallic and noise (0-1)
            },
            inputs: {
                vel: new Float32Array(bufferSize).fill(10),
                trigOpen: new Float32Array(bufferSize),
                trigClosed: new Float32Array(bufferSize)
            },
            outputs: { out },
            leds,

            process() {
                const selectedModel = this.params.model === 1;
                let modeled = hitModel ?? selectedModel;
                const decayParam = clamp(finiteOr(this.params.decay, 0.5), 0, 1);
                const sizzleParam = clamp(finiteOr(this.params.sizzle, 0.5), 0, 1);
                const blendParam = clamp(finiteOr(this.params.blend, 0.5), 0, 1);

                // Sizzle affects frequency multiplier
                const freqMult = 0.5 + sizzleParam * 1.5; // 0.5x to 2x
                for (let o = 0; o < baseFreqs.length; o++) {
                    phaseIncrements[o] = baseFreqs[o] * freqMult / sampleRate;
                }

                // Bandpass filter coefficients affected by sizzle
                const bpFreq = Math.min(4000 + sizzleParam * 8000, sampleRate * 0.45);
                const bpQ = 2 + sizzleParam * 4;
                const w0 = (2 * Math.PI * bpFreq) / sampleRate;
                const alpha = Math.sin(w0) / (2 * bpQ);
                const b0 = alpha;
                const a1 = -2 * Math.cos(w0);
                const a2 = 1 - alpha;
                const norm = 1 + alpha;

                let peak = 0;

                for (let i = 0; i < bufferSize; i++) {
                    const trigOpen = finiteOr(this.inputs.trigOpen[i]);
                    const trigClosed = finiteOr(this.inputs.trigClosed[i]);

                    // Open hat trigger
                    // Note: oscillators are intentionally free-running (not phase-reset)
                    // This matches 808 behavior where slight variation per hit is desirable
                    if (trigOpen >= 1 && lastTrigOpen < 1) {
                        ampEnv = 1;
                        modeled = hitModel = selectedModel;
                        velocity = clamp(finiteOr(this.inputs.vel[i]) / 10);
                        attackEnvelope = 1;
                        attackRate = Math.exp(-4.5 / (sampleRate * .035));

                        // Open hat: longer decay (100ms to 800ms)
                        const decayMs = (100 + decayParam * 700) * (modeled ? .55 + .45 * velocity : 1);
                        const decaySamples = (decayMs / 1000) * sampleRate;
                        decayRate = Math.exp(-4.5 / decaySamples);
                    }
                    lastTrigOpen = trigOpen;

                    // Closed hat trigger (also chokes open hat)
                    if (trigClosed >= 1 && lastTrigClosed < 1) {
                        ampEnv = 1;
                        modeled = hitModel = selectedModel;
                        velocity = clamp(finiteOr(this.inputs.vel[i]) / 10);
                        attackEnvelope = 1;
                        attackRate = Math.exp(-4.5 / (sampleRate * .009));

                        // Closed hat: short decay (10ms to 80ms)
                        const decayMs = (10 + decayParam * 70) * (modeled ? .55 + .45 * velocity : 1);
                        const decaySamples = (decayMs / 1000) * sampleRate;
                        decayRate = Math.exp(-4.5 / decaySamples);
                    }
                    lastTrigClosed = trigClosed;

                    // Generate 6 square wave oscillators
                    let metallic = 0;
                    for (let o = 0; o < 6; o++) {
                        const phaseInc = phaseIncrements[o];
                        oscPhases[o] += phaseInc;
                        if (oscPhases[o] > 1) oscPhases[o] -= 1;

                        // Square wave
                        const p = oscPhases[o];
                        let square = p < .5 ? 1 : -1;
                        if (modeled) square += polyBlep(p, phaseInc) - polyBlep(p < .5 ? p + .5 : p - .5, phaseInc);
                        metallic += square;
                    }
                    metallic /= 6; // Normalize

                    // Generate noise
                    noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
                    const noise = ((noiseState >>> 16) / 32768 - 1);

                    // Bandpass filter the mixed signal for cymbal character
                    const input = metallic * (1 - blendParam * 0.5) + noise * blendParam;

                    // Simple 2-pole bandpass
                    const filtered = (b0 * (input - twoSamplesAgo) - a1 * bpState1 - a2 * bpState2) / norm;
                    twoSamplesAgo = previousInput;
                    previousInput = input;
                    bpState2 = bpState1;
                    bpState1 = filtered;

                    // Apply envelope
                    let sample = filtered * ampEnv;
                    if (modeled) {
                        airState += airTracking * (noise - airState);
                        const air = (noise - airState) * blendParam * .2 * velocity;
                        sample = (filtered + air) * (.35 * ampEnv + (.35 + .3 * velocity) * attackEnvelope);
                        attackEnvelope *= attackRate;
                        if (attackEnvelope < 1e-7) attackEnvelope = 0;
                    }

                    // Soft clip
                    if (sample !== 0) sample = Math.tanh(sample * 2);

                    // Scale to audio range
                    out[i] = sample * 5 * velocity;

                    peak = Math.max(peak, Math.abs(out[i]));

                    // Decay envelope
                    ampEnv *= decayRate;
                    if (ampEnv < 1e-6) ampEnv = 0;
                }

                // Update LED
                leds.active = Math.max(peak / 10, leds.active * ledDecay);
            },

            reset() {
                out.fill(0);
                velocity = 1;
                hitModel = null;
                for (let i = 0; i < 6; i++) oscPhases[i] = 0;
                ampEnv = 0;
                attackEnvelope = airState = 0;
                lastTrigOpen = 0;
                lastTrigClosed = 0;
                noiseState = INITIAL_NOISE_STATE;
                bpState1 = 0;
                bpState2 = 0;
                previousInput = 0;
                twoSamplesAgo = 0;
                leds.active = 0;
            }
        };
    },

    ui: {
        leds: ['active'],
        knobs: [
            { id: 'decay', label: 'Decay', param: 'decay', min: 0, max: 1, default: 0.5 },
            { id: 'sizzle', label: 'Sizzle', param: 'sizzle', min: 0, max: 1, default: 0.5 },
            { id: 'blend', label: 'Blend', param: 'blend', min: 0, max: 1, default: 0.5 }
        ],
        switches: [{ id: 'model', label: 'Metal', param: 'model', positions: ['Classic', 'Metal'], default: 0 }],
        inputs: [
            { id: 'trigOpen', label: 'Open', port: 'trigOpen', signal: 'trigger' },
            { id: 'trigClosed', label: 'Clsd', port: 'trigClosed', signal: 'trigger' },
            { id: 'vel', label: 'Vel', port: 'vel', signal: 'cv', voltage: { min: 0, max: 10, normal: 10 } }
        ],
        socketLayout: { columns: [{ columns: 1, ports: ['trigOpen', 'trigClosed', 'vel', 'out'] }] },
        outputs: [
            { id: 'out', label: 'Out', port: 'out', signal: 'audio' }
        ]
    }
};
