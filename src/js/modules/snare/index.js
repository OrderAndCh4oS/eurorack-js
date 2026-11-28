/**
 * SNARE - Snare Drum Synthesizer
 *
 * Based on 2hp Snare module specifications.
 * - Snap: controls attack intensity and noise amount (simulates snare wires)
 * - Decay: controls envelope length
 * - Pitch: controls oscillator frequency with 1V/Oct tracking
 * - CV over all parameters
 * - Trigger input
 *
 * Synthesis: Triangle oscillator + filtered noise mixed together
 */

import { createOversampler2x } from '../../utils/oversampling.js';
import { clamp } from '../../utils/math.js';

const finiteOr = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const INITIAL_NOISE_STATE = 0;

export default {
    id: 'snare',
    name: 'SNARE',
    hp: 4,
    color: 'module-color-eight',
    category: 'voice',
    insertionDefaults: { model: 1 },

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const leds = { active: 0 };

        // Oscillator state
        const antialias = createOversampler2x();
        let phase = 0;
        let overtonePhase = 0;
        let stickPhase = 0;
        let stick = 0;
        let overtone = 0;
        let wireLow = 0;
        let wireHigh = 0;
        const wireHP = 1 - Math.exp(-2 * Math.PI * 1800 / sampleRate);
        const wireLP = 1 - Math.exp(-2 * Math.PI * 5000 / sampleRate);
        const stickRate = Math.exp(-4.5 / (.0025 * sampleRate));
        let ampEnv = 0;
        let noiseEnv = 0;

        // Noise state (simple white noise)
        let noiseState = INITIAL_NOISE_STATE;

        let velocity = 1;
        let hitModel = null;
        let dc = 0;
        const dcTracking = 1 - Math.exp(-2 * Math.PI * 8 / sampleRate);

        // Trigger detection
        let lastTrig = 0;

        // LED decay
        const ledDecay = Math.exp(-1 / (sampleRate * 0.1) * bufferSize);

        // Envelope rates
        let ampDecayRate = 0;
        let noiseDecayRate = 0;

        // Base frequencies for snare body (Hz)
        const BASE_FREQ_MIN = 100;
        const BASE_FREQ_MAX = 400;

        // Simple noise filter state
        let noiseFilterState = 0;
        const noiseTracking = 1 - Math.pow(0.85, 44100 / sampleRate);

        return {
            params: {
                model: 0,
                snap: 0.5,    // Noise/attack intensity (0-1)
                decay: 0.5,   // Decay time (0-1)
                pitch: 0.5    // Body pitch (0-1)
            },
            inputs: {
                vel: new Float32Array(bufferSize).fill(10),
                trigger: new Float32Array(bufferSize),
                pitchCV: new Float32Array(bufferSize),
                decayCV: new Float32Array(bufferSize),
                snapCV: new Float32Array(bufferSize)
            },
            outputs: { out },
            leds,

            process() {
                const selectedModel = this.params.model === 1;
                let modeled = hitModel ?? selectedModel;
                const snapParam = clamp(finiteOr(this.params.snap, 0.5), 0, 1);
                const decayParam = clamp(finiteOr(this.params.decay, 0.5), 0, 1);
                const pitchParam = clamp(finiteOr(this.params.pitch, 0.5), 0, 1);

                let peak = 0;

                for (let i = 0; i < bufferSize; i++) {
                    const trig = finiteOr(this.inputs.trigger[i]);

                    // Rising edge detection
                    if (trig >= 1 && lastTrig < 1) {
                        if (modeled !== selectedModel) {
                            antialias.reset();
                            dc = 0;
                            wireLow = wireHigh = 0;
                        }
                        modeled = hitModel = selectedModel;
                        velocity = clamp(finiteOr(this.inputs.vel[i]) / 10);
                        if (velocity === 0) dc = 0;
                        overtonePhase = stickPhase = 0;
                        stick = overtone = 1;
                        phase = 0;     // Reset phase for consistent attack
                        ampEnv = 1;
                        noiseEnv = 1;

                        // Calculate decay rates based on decay param + CV
                        const decayCV = finiteOr(this.inputs.decayCV[i]) / 5;
                        const totalDecay = clamp(decayParam + decayCV * 0.5, 0.05, 1);

                        // Body amplitude decay: 30ms to 300ms
                        const ampDecayMs = 30 + totalDecay * 270;
                        const ampDecaySamples = (ampDecayMs / 1000) * sampleRate;
                        ampDecayRate = Math.exp(-4.5 / ampDecaySamples);

                        // Noise decay: faster, 10ms to 150ms
                        const noiseDecayMs = 10 + totalDecay * 140;
                        const noiseDecaySamples = (noiseDecayMs / 1000) * sampleRate;
                        noiseDecayRate = Math.exp(-4.5 / noiseDecaySamples);
                    }
                    lastTrig = trig;

                    // Calculate frequency
                    const pitchCV = clamp(finiteOr(this.inputs.pitchCV[i]), -5, 5);
                    const baseFreq = BASE_FREQ_MIN + pitchParam * (BASE_FREQ_MAX - BASE_FREQ_MIN);
                    const freq = Math.min(baseFreq * Math.pow(2, pitchCV), sampleRate * 0.45);

                    // Triangle oscillator for body
                    const phaseInc = (freq / sampleRate);
                    phase = (phase + phaseInc) % 1;

                    // Triangle wave: 4 * |phase - 0.5| - 1
                    const triSample = 4 * Math.abs(phase - 0.5) - 1;

                    // Generate noise
                    noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
                    const noise = ((noiseState >>> 16) / 32768 - 1);

                    // Highpass filter the noise for snare character
                    const filteredNoise = noise - noiseFilterState;
                    noiseFilterState += noiseTracking * filteredNoise;

                    // Mix body and noise based on snap parameter + CV
                    const snapCV = finiteOr(this.inputs.snapCV[i]) / 5;
                    const totalSnap = clamp(snapParam + snapCV * 0.5, 0, 1);

                    // Body with envelope
                    const body = triSample * ampEnv * (1 - totalSnap * 0.5);

                    // Noise with envelope and snap amount
                    const snareNoise = filteredNoise * noiseEnv * totalSnap;

                    // Mix and apply soft clipping
                    let sample = body + snareNoise * 1.5;
                    if (modeled) {
                        overtonePhase = (overtonePhase + Math.min(.45, phaseInc * 1.55)) % 1;
                        stickPhase = (stickPhase + Math.min(.45, phaseInc * 7.5)) % 1;
                        const shell = .75 * Math.sin(2 * Math.PI * phase) * ampEnv
                            + .32 * Math.sin(2 * Math.PI * overtonePhase) * overtone;
                        wireLow += wireHP * (noise - wireLow);
                        const high = noise - wireLow;
                        wireHigh += wireLP * (high - wireHigh);
                        const air = (high - wireHigh) * (.08 + .35 * velocity);
                        const wires = (wireHigh + air) * noiseEnv * totalSnap * (1 + velocity);
                        const stickHit = Math.sin(2 * Math.PI * stickPhase) * stick * (.12 + .55 * velocity);
                        const excitation = 1.15 * (shell * (1 - .5 * totalSnap) + wires + stickHit);
                        const even = antialias.up(excitation);
                        sample = antialias.down(Math.tanh(even), Math.tanh(antialias.odd));
                        stick *= stickRate;
                        overtone *= ampDecayRate * ampDecayRate;
                        if (stick < 1e-7) stick = 0;
                        if (overtone < 1e-7) overtone = 0;
                    } else {
                        sample = Math.tanh(sample * 1.2);
                    }

                    // Scale to audio range
                    let volts = sample * 5 * velocity;
                    if (modeled) {
                        dc += dcTracking * (volts - dc);
                        volts = clamp(volts - dc, -5, 5);
                    }
                    out[i] = volts;

                    peak = Math.max(peak, Math.abs(out[i]));

                    // Decay envelopes
                    ampEnv *= ampDecayRate;
                    noiseEnv *= noiseDecayRate;

                    // Kill denormals
                    if (ampEnv < 1e-6) ampEnv = 0;
                    if (noiseEnv < 1e-6) noiseEnv = 0;
                }

                // Update LED
                leds.active = Math.max(peak / 10, leds.active * ledDecay);
            },

            reset() {
                out.fill(0);
                velocity = 1;
                hitModel = null;
                dc = 0;
                antialias.reset();
                overtonePhase = stickPhase = overtone = stick = wireLow = wireHigh = 0;
                phase = 0;
                ampEnv = 0;
                noiseEnv = 0;
                lastTrig = 0;
                noiseState = INITIAL_NOISE_STATE;
                noiseFilterState = 0;
                leds.active = 0;
            }
        };
    },

    ui: {
        leds: ['active'],
        knobs: [
            { id: 'snap', label: 'Snap', param: 'snap', min: 0, max: 1, default: 0.5 },
            { id: 'decay', label: 'Decay', param: 'decay', min: 0, max: 1, default: 0.5 },
            { id: 'pitch', label: 'Pitch', param: 'pitch', min: 0, max: 1, default: 0.5 }
        ],
        switches: [{ id: 'model', label: 'Shell', param: 'model', positions: ['Classic', 'Shell'], default: 0 }],
        inputs: [
            { id: 'trigger', label: 'Trig', port: 'trigger', signal: 'trigger' },
            { id: 'pitchCV', label: 'V/O', port: 'pitchCV', signal: 'cv' },
            { id: 'decayCV', label: 'Dcy', port: 'decayCV', signal: 'cv' },
            { id: 'snapCV', label: 'Snp', port: 'snapCV', signal: 'cv' },
            { id: 'vel', label: 'Vel', port: 'vel', signal: 'cv', voltage: { min: 0, max: 10, normal: 10 } }
        ],
        socketLayout: { columns: [{ columns: 2, ports: ['trigger', 'vel', 'pitchCV', 'decayCV', 'snapCV', 'out'] }] },
        outputs: [
            { id: 'out', label: 'Out', port: 'out', signal: 'audio' }
        ]
    }
};
