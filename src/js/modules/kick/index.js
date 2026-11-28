/**
 * KICK - Bass Drum Synthesizer
 *
 * Based on 2hp Kick module specifications.
 * - Pitch with 1V/Oct tracking across 5 octaves
 * - Decay control for envelope length
 * - Tone control for harmonic content (soft clipping)
 * - CV over all parameters
 * - Trigger input
 *
 * Synthesis: Sine oscillator with pitch envelope sweep + amplitude envelope
 */

import { createOversampler2x } from '../../utils/oversampling.js';
import { clamp } from '../../utils/math.js';

const finiteOr = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

export default {
    id: 'kick',
    name: 'KICK',
    hp: 4,
    color: 'module-color-six',
    category: 'voice',
    insertionDefaults: { model: 1 },

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const leds = { active: 0 };

        // Oscillator state
        let phase = 0;
        let ampEnv = 0;
        let pitchEnv = 0;
        let beater = 0;
        const beaterDecay = Math.exp(-4.5 / (.012 * sampleRate));
        const releaseDecay = Math.exp(-4.5 / (.002 * sampleRate));
        const antialias = createOversampler2x();
        let released = 0;
        let previousOutput = 0;

        let velocity = 1;
        let hitModel = null;
        let dc = 0;
        const dcTracking = 1 - Math.exp(-2 * Math.PI * 8 / sampleRate);

        // Trigger detection
        let lastTrig = 0;

        // LED decay
        const ledDecay = Math.exp(-1 / (sampleRate * 0.1) * bufferSize);

        // Envelope rates (calculated per trigger)
        let ampDecayRate = 0;
        let pitchDecayRate = 0;

        // Base frequencies for kick (Hz)
        const BASE_FREQ_MIN = 30;   // Low kick
        const BASE_FREQ_MAX = 150;  // High kick

        return {
            params: {
                model: 0,
                pitch: 0.3,   // Base pitch (0-1)
                decay: 0.5,   // Decay time (0-1)
                tone: 0.3,    // Harmonic content / distortion (0-1)
                click: 0.5    // Click/sweep amount (0-1): 0=subtle thump, 1=zappy 808
            },
            inputs: {
                vel: new Float32Array(bufferSize).fill(10),
                trigger: new Float32Array(bufferSize),
                pitchCV: new Float32Array(bufferSize),
                decayCV: new Float32Array(bufferSize),
                toneCV: new Float32Array(bufferSize)
            },
            outputs: { out },
            leds,

            process() {
                const selectedModel = this.params.model === 1;
                let modeled = hitModel ?? selectedModel;
                const basePitch = clamp(finiteOr(this.params.pitch, 0.3), 0, 1);
                const decayParam = clamp(finiteOr(this.params.decay, 0.5), 0, 1);
                const toneParam = clamp(finiteOr(this.params.tone, 0.3), 0, 1);
                const clickParam = clamp(finiteOr(this.params.click, 0.5), 0, 1);

                // Click knob controls pitch sweep (0-4 octaves)
                // Higher values = more "zappy" attack, lower = mellow thump
                const pitchSweepOctaves = clickParam * 4;

                let peak = 0;

                for (let i = 0; i < bufferSize; i++) {
                    const trig = finiteOr(this.inputs.trigger[i]);

                    // Rising edge detection (threshold ~1V)
                    if (trig >= 1 && lastTrig < 1) {
                        if (modeled !== selectedModel) dc = 0;
                        modeled = hitModel = selectedModel;
                        velocity = clamp(finiteOr(this.inputs.vel[i]) / 10);
                        if (velocity === 0) dc = 0;
                        beater = 1;
                        released = modeled && velocity > 0 ? previousOutput : 0;
                        if (modeled) antialias.reset();
                        // Trigger new kick
                        phase = 0;     // Reset phase for consistent attack
                        ampEnv = 1;
                        pitchEnv = 1;

                        // Calculate decay rates based on decay param + CV
                        const decayCV = finiteOr(this.inputs.decayCV[i]) / 5; // 0-5V -> 0-1
                        const totalDecay = clamp(decayParam + decayCV * 0.5, 0.05, 1);

                        // Amplitude decay: 20ms to 500ms
                        const ampDecayMs = 20 + totalDecay * 480;
                        const ampDecaySamples = (ampDecayMs / 1000) * sampleRate;
                        ampDecayRate = Math.exp(-4.5 / ampDecaySamples);

                        // Pitch decay: faster than amplitude (5ms to 100ms)
                        const pitchDecayMs = 5 + totalDecay * 95;
                        const pitchDecaySamples = (pitchDecayMs / 1000) * sampleRate;
                        pitchDecayRate = Math.exp(-4.5 / pitchDecaySamples);
                    }
                    lastTrig = trig;

                    // Calculate frequency with pitch envelope
                    const pitchCV = clamp(finiteOr(this.inputs.pitchCV[i]), -5, 5);
                    const baseFreq = BASE_FREQ_MIN + basePitch * (BASE_FREQ_MAX - BASE_FREQ_MIN);

                    // Apply 1V/Oct from CV
                    const freqWithCV = baseFreq * Math.pow(2, pitchCV);

                    // Apply pitch envelope (sweeps from higher to base)
                    const pitchSweepMult = modeled
                        ? 1 + clickParam * ((.45 + .65 * velocity) * pitchEnv + (1 + 5 * velocity) * beater)
                        : 1 + pitchEnv * pitchSweepOctaves;
                    const freq = Math.min(freqWithCV * pitchSweepMult, sampleRate * 0.45);

                    // Sine oscillator
                    const phaseInc = (freq / sampleRate) * Math.PI * 2;
                    phase = (phase + phaseInc) % (Math.PI * 2);

                    let sample = Math.sin(phase);

                    // Apply tone (soft clipping / distortion)
                    const toneCV = finiteOr(this.inputs.toneCV[i]) / 5; // 0-5V -> 0-1
                    const totalTone = clamp(toneParam + toneCV * 0.5, 0, 1);

                    if (modeled) {
                        // Generate both excitation samples analytically before the octave-rate decimator.
                        const drive = 1 + totalTone * 4;
                        const halfWave = Math.sin(phase - phaseInc / 2);
                        sample = antialias.down(Math.tanh(halfWave * drive), Math.tanh(sample * drive)) / Math.tanh(drive);
                        beater *= beaterDecay;
                    } else if (totalTone > 0) {
                        // Soft clipping using tanh
                        const drive = 1 + totalTone * 4; // 1x to 5x drive
                        sample = Math.tanh(sample * drive) / Math.tanh(drive);
                    }

                    // Apply amplitude envelope
                    sample *= ampEnv;

                    // Scale to audio range
                    let volts = sample * 5 * velocity;
                    if (modeled) {
                        volts += released;
                        dc += dcTracking * (volts - dc);
                        volts = clamp(volts - dc, -5, 5);
                    }
                    out[i] = volts;
                    previousOutput = out[i];
                    released *= releaseDecay;
                    if (Math.abs(released) < 1e-9) released = 0;

                    peak = Math.max(peak, Math.abs(out[i]));

                    // Decay envelopes
                    ampEnv *= ampDecayRate;
                    pitchEnv *= pitchDecayRate;

                    // Kill denormals
                    if (ampEnv < 1e-6) ampEnv = 0;
                    if (pitchEnv < 1e-6) pitchEnv = 0;
                }

                // Update LED
                leds.active = Math.max(peak / 10, leds.active * ledDecay);
            },

            reset() {
                out.fill(0);
                velocity = 1;
                hitModel = null;
                dc = 0;
                beater = released = previousOutput = 0;
                antialias.reset();
                phase = 0;
                ampEnv = 0;
                pitchEnv = 0;
                lastTrig = 0;
                leds.active = 0;
            }
        };
    },

    ui: {
        leds: ['active'],
        knobs: [
            { id: 'pitch', label: 'Pitch', param: 'pitch', min: 0, max: 1, default: 0.3 },
            { id: 'decay', label: 'Decay', param: 'decay', min: 0, max: 1, default: 0.5 },
            { id: 'tone', label: 'Tone', param: 'tone', min: 0, max: 1, default: 0.3 },
            { id: 'click', label: 'Click', param: 'click', min: 0, max: 1, default: 0.5 }
        ],
        switches: [{ id: 'model', label: 'Beater', param: 'model', positions: ['Classic', 'Beater'], default: 0 }],
        inputs: [
            { id: 'trigger', label: 'Trig', port: 'trigger', signal: 'trigger' },
            { id: 'pitchCV', label: 'V/O', port: 'pitchCV', signal: 'cv' },
            { id: 'decayCV', label: 'Dcy', port: 'decayCV', signal: 'cv' },
            { id: 'toneCV', label: 'Tone', port: 'toneCV', signal: 'cv' },
            { id: 'vel', label: 'Vel', port: 'vel', signal: 'cv', voltage: { min: 0, max: 10, normal: 10 } }
        ],
        socketLayout: { columns: [{ columns: 2, ports: ['trigger', 'vel', 'pitchCV', 'decayCV', 'toneCV', 'out'] }] },
        outputs: [
            { id: 'out', label: 'Out', port: 'out', signal: 'audio' }
        ]
    }
};
