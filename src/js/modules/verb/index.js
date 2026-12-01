/**
 * VERB - Stereo Reverb
 *
 * Based on 2hp Verb specifications.
 * A lush stereo reverb with adjustable time, damping, and mix.
 *
 * Features:
 * - Time knob (reverb decay length)
 * - Damp knob (high frequency damping)
 * - Mix knob (dry/wet balance)
 * - CV input for Mix
 * - Stereo I/O with mono normalization
 */

import { createLinearCircularReader } from '../../utils/interpolation.js';
import { createControlSmoother } from '../../utils/slew.js';
import { addRoomModes } from './rooms.js';
import { clamp } from '../../utils/math.js';
import { softLimitVoltage } from '../../utils/voltage.js';

// Freeverb-style comb filter delay times (in samples at 44100Hz)
const COMB_DELAYS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_DELAYS = [556, 441, 341, 225];

// Stereo spread (offset for right channel)
const STEREO_SPREAD = 23;

// Early reflection tap times (in seconds) - creates spatial cues
// These are prime-ish numbers to avoid modal buildup
const EARLY_TAPS_L = [0.011, 0.017, 0.023, 0.031, 0.041, 0.053];
const EARLY_TAPS_R = [0.013, 0.019, 0.029, 0.037, 0.047, 0.059];
// Gain per tap (decreasing with time)
const EARLY_GAINS = [0.35, 0.30, 0.25, 0.20, 0.15, 0.10];
const quiet = x => Math.abs(x) < 1e-24 ? 0 : x;

export default {
    id: 'verb',
    name: 'VERB',
    hp: 4,
    color: 'module-color-ten',
    category: 'effect',

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const outL = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);

        // Scale delay times for sample rate
        const rateScale = sampleRate / 44100;

        // Create comb filters for left and right channels
        function makeComb(delay) {
            const buffer = new Float32Array(Math.floor(delay * rateScale) + 1);
            return { buffer, read: createLinearCircularReader(buffer), index: 0, filterStore: 0 };
        }
        const combsL = COMB_DELAYS.map(makeComb);
        const combsR = COMB_DELAYS.map(delay => makeComb(delay + STEREO_SPREAD));

        // Create allpass filters for left and right channels
        const allpassL = ALLPASS_DELAYS.map(delay => ({
            buffer: new Float32Array(Math.floor(delay * rateScale) + 1),
            index: 0
        }));

        const allpassR = ALLPASS_DELAYS.map(delay => ({
            buffer: new Float32Array(Math.floor((delay + STEREO_SPREAD) * rateScale) + 1),
            index: 0
        }));

        // Early reflections delay line (shared buffer for multi-tap read)
        const maxEarlyDelay = Math.max(...EARLY_TAPS_L, ...EARLY_TAPS_R);
        const earlyBufferSize = Math.floor(maxEarlyDelay * sampleRate) + 1;
        const earlyBufferL = new Float32Array(earlyBufferSize);
        const earlyBufferR = new Float32Array(earlyBufferSize);
        let earlyWriteIndex = 0;

        // Pre-calculate tap positions in samples
        const earlyTapSamplesL = EARLY_TAPS_L.map(t => Math.floor(t * sampleRate));
        const earlyTapSamplesR = EARLY_TAPS_R.map(t => Math.floor(t * sampleRate));

        // Own input buffers (for reset pattern)
        const ownAudioL = new Float32Array(bufferSize);
        const ownAudioR = new Float32Array(bufferSize);
        let rightInputConnected = false;
        const preL = new Float32Array(Math.ceil(sampleRate * 0.12) + 2);
        const preR = new Float32Array(preL.length);
        const readPreL = createLinearCircularReader(preL);
        const readPreR = createLinearCircularReader(preR);
        const smooth = 1 - Math.exp(-1 / (0.015 * sampleRate));
        const phaseStep = 2 * Math.PI * 0.31 / sampleRate;
        let preIndex = 0, dcL = 0, dcR = 0;
        let preSamples = 0, lowCoeff = 0, depth = 0, phase = 0;
        let firstBlock = true;

        const controls = createControlSmoother(sampleRate, ['time', 'damp', 'mix']);
        const hall = {
            params: {
                time: 0.5,   // 0-1 (reverb decay time)
                damp: 0.5,   // 0-1 (high frequency damping)
                lowCut: 0,   // Hz, with an 8 Hz protection floor
                preDelay: 0, // ms
                modDepth: 0,
                mix: 0.5     // 0-1 (0 = dry, 1 = wet)
            },

            inputs: {
                audioL: ownAudioL,
                audioR: ownAudioR,
                mixCV: new Float32Array(bufferSize)
            },

            outputs: {
                outL,
                outR
            },

            leds: {
                active: 0
            },

            process() {
                controls.prepare(this.params);
                const audioL = this.inputs.audioL;
                const audioR = this.inputs.audioR;
                const mixCV = this.inputs.mixCV;

                const cutoff = Math.max(8, clamp(this.params.lowCut, 0, 400));
                const targetLowCoeff = 1 - Math.exp(-2 * Math.PI * cutoff / sampleRate);
                const targetPre = clamp(this.params.preDelay, 0, 120) * sampleRate / 1000;
                const targetDepth = clamp(this.params.modDepth) * sampleRate * 0.0006;
                if (firstBlock) {
                    lowCoeff = targetLowCoeff;
                    preSamples = targetPre;
                    depth = targetDepth;
                    firstBlock = false;
                }
                let peakLevel = 0;

                for (let i = 0; i < bufferSize; i++) {
                    const inputL = Number.isFinite(audioL[i]) ? audioL[i] : 0;
                    // Physical jack normalization depends on cable presence, not
                    // whether the right-channel waveform is crossing zero.
                    const right = rightInputConnected ? audioR[i] : inputL;
                    const inputR = Number.isFinite(right) ? right : 0;

                    controls.advance();
                    const { time, damp, mix } = controls.values;
                    const feedback = 0.7 + time * 0.28;
                    const damp1 = damp * 0.4;
                    const damp2 = 1 - damp1;
                    // Mix modulation
                    const modulatedMix = Math.max(0, Math.min(1, mix + (Number.isFinite(mixCV[i]) ? mixCV[i] / 10 : 0)));

                    // --- Early Reflections (multi-tap delay) ---
                    // Write current input to early reflection buffers
                    lowCoeff += smooth * (targetLowCoeff - lowCoeff);
                    preSamples += smooth * (targetPre - preSamples);
                    depth += smooth * (targetDepth - depth);
                    dcL = quiet(dcL + lowCoeff * (inputL - dcL));
                    dcR = quiet(dcR + lowCoeff * (inputR - dcR));
                    preL[preIndex] = quiet(inputL - dcL);
                    preR[preIndex] = quiet(inputR - dcR);
                    const sendL = readPreL(preIndex - preSamples);
                    const sendR = readPreR(preIndex - preSamples);
                    preIndex = (preIndex + 1) % preL.length;
                    earlyBufferL[earlyWriteIndex] = sendL;
                    earlyBufferR[earlyWriteIndex] = sendR;

                    // Read from multiple tap positions for early reflections
                    let earlyL = 0;
                    let earlyR = 0;
                    for (let t = 0; t < earlyTapSamplesL.length; t++) {
                        const readIdxL = (earlyWriteIndex - earlyTapSamplesL[t] + earlyBufferSize) % earlyBufferSize;
                        const readIdxR = (earlyWriteIndex - earlyTapSamplesR[t] + earlyBufferSize) % earlyBufferSize;
                        earlyL += earlyBufferL[readIdxL] * EARLY_GAINS[t];
                        earlyR += earlyBufferR[readIdxR] * EARLY_GAINS[t];
                    }
                    earlyWriteIndex = (earlyWriteIndex + 1) % earlyBufferSize;

                    // Scale input for late reverb (prevent clipping in feedback)
                    // Mix dry input with early reflections for late reverb input
                    const inputScaled = ((sendL + sendR) * 0.5 + (earlyL + earlyR) * 0.3) * 0.015;

                    // Process through parallel comb filters (late reverb)
                    let wetL = 0;
                    let wetR = 0;

                    const moving = depth > 1e-5;
                    const offsetL = moving ? depth * (1 + Math.sin(phase)) : 0;
                    const offsetR = moving ? depth * (1 + Math.cos(phase)) : 0;
                    phase += phaseStep;
                    if (phase >= 2 * Math.PI) phase -= 2 * Math.PI;
                    for (let c = 0; c < combsL.length; c++) {
                        // Left channel comb
                        const combL = combsL[c];
                        const bufLenL = combL.buffer.length;
                        const outputL = moving ? combL.read(combL.index + offsetL) : combL.buffer[combL.index];

                        // Apply damping (lowpass filter on feedback)
                        combL.filterStore = quiet((outputL * damp2) + (combL.filterStore * damp1));

                        // Write to buffer with feedback
                        combL.buffer[combL.index] = quiet(inputScaled + (combL.filterStore * feedback));
                        combL.index = (combL.index + 1) % bufLenL;
                        wetL += outputL;

                        // Right channel comb
                        const combR = combsR[c];
                        const bufLenR = combR.buffer.length;
                        const outputR = moving ? combR.read(combR.index + offsetR) : combR.buffer[combR.index];

                        combR.filterStore = quiet((outputR * damp2) + (combR.filterStore * damp1));
                        combR.buffer[combR.index] = quiet(inputScaled + (combR.filterStore * feedback));
                        combR.index = (combR.index + 1) % bufLenR;
                        wetR += outputR;
                    }

                    // Process through series allpass filters
                    for (let a = 0; a < allpassL.length; a++) {
                        // Left allpass
                        const apL = allpassL[a];
                        const bufLenL = apL.buffer.length;
                        const bufOutL = apL.buffer[apL.index];
                        apL.buffer[apL.index] = quiet(wetL + (bufOutL * 0.5));
                        wetL = quiet(bufOutL - wetL);
                        apL.index = (apL.index + 1) % bufLenL;

                        // Right allpass
                        const apR = allpassR[a];
                        const bufLenR = apR.buffer.length;
                        const bufOutR = apR.buffer[apR.index];
                        apR.buffer[apR.index] = quiet(wetR + (bufOutR * 0.5));
                        wetR = quiet(bufOutR - wetR);
                        apR.index = (apR.index + 1) % bufLenR;
                    }

                    // Scale wet output (late reverb)
                    wetL *= 1.5;
                    wetR *= 1.5;

                    // Combine early reflections with late reverb for full wet signal
                    const fullWetL = earlyL + wetL;
                    const fullWetR = earlyR + wetR;

                    // Mix dry and wet (early + late)
                    outL[i] = softLimitVoltage(
                        inputL * (1 - modulatedMix) + fullWetL * modulatedMix,
                        5
                    );
                    outR[i] = softLimitVoltage(
                        inputR * (1 - modulatedMix) + fullWetR * modulatedMix,
                        5
                    );

                    // Track peak for LED
                    peakLevel = Math.max(peakLevel, Math.abs(outL[i]), Math.abs(outR[i]));
                }

                // Update LED (normalized to 0-1)
                this.leds.active = Math.min(1, peakLevel / 5);

                // Reset inputs if they were replaced by routing
            },

            onInputConnected(port) {
                if (port === 'audioR') rightInputConnected = true;
            },

            onInputDisconnected(port) {
                if (port === 'audioR') rightInputConnected = false;
            },

            reset() {
                controls.reset();
                // Clear all comb filter buffers
                for (const comb of combsL) {
                    comb.buffer.fill(0);
                    comb.index = 0;
                    comb.filterStore = 0;
                }
                for (const comb of combsR) {
                    comb.buffer.fill(0);
                    comb.index = 0;
                    comb.filterStore = 0;
                }

                // Clear all allpass filter buffers
                for (const ap of allpassL) {
                    ap.buffer.fill(0);
                    ap.index = 0;
                }
                for (const ap of allpassR) {
                    ap.buffer.fill(0);
                    ap.index = 0;
                }

                // Clear early reflection buffers
                earlyBufferL.fill(0);
                earlyBufferR.fill(0);
                earlyWriteIndex = 0;
                preL.fill(0);
                preR.fill(0);
                preIndex = dcL = dcR = phase = 0;
                firstBlock = true;

                outL.fill(0);
                outR.fill(0);
                this.leds.active = 0;
            }
        };
        return addRoomModes(hall, sampleRate, () => rightInputConnected);
    },

    ui: {
        leds: ['active'],
        knobs: [
            { id: 'time', label: 'Time', small: true, param: 'time', min: 0, max: 1, default: 0.5 },
            { id: 'damp', label: 'Damp', small: true, param: 'damp', min: 0, max: 1, default: 0.5 },
            { id: 'lowCut', label: 'Low Hz', small: true, param: 'lowCut', min: 0, max: 400, default: 0 },
            { id: 'preDelay', label: 'Pre ms', small: true, param: 'preDelay', min: 0, max: 120, default: 0 },
            { id: 'modDepth', label: 'Mod', small: true, param: 'modDepth', min: 0, max: 1, default: 0 },
            { id: 'mix', label: 'Mix', small: true, param: 'mix', min: 0, max: 1, default: 0.5 }
        ],
        switches: [{ id: 'mode', label: 'Mode', param: 'mode', positions: ['Hall', 'Small', 'Dirty'], default: 0 }],
        inputs: [
            { id: 'audioL', label: 'L', port: 'audioL', signal: 'audio' },
            { id: 'audioR', label: 'R', port: 'audioR', signal: 'audio' },
            { id: 'mixCV', label: 'Mix', port: 'mixCV', signal: 'cv' }
        ],
        outputs: [
            { id: 'outL', label: 'L', port: 'outL', signal: 'audio' },
            { id: 'outR', label: 'R', port: 'outR', signal: 'audio' }
        ]
    }
};
