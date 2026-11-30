/**
 * CRUSH - Bitcrusher Effect
 *
 * Lo-fi effect that reduces bit depth and sample rate for digital distortion/aliasing.
 * Creates crunchy, retro digital artifacts.
 *
 * Features:
 * - Bits knob (bit depth reduction)
 * - Rate knob (sample rate reduction)
 * - Mix knob (dry/wet balance)
 * - Stereo inputs/outputs
 * - Active LED indicator
 */

import { softLimitVoltage } from '../../utils/voltage.js';

function normalized(value, fallback) {
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

function quantize(volts, halfLevels) {
    const magnitude = Math.round(Math.abs(volts) / 5 * halfLevels);
    return Math.sign(volts) * magnitude / halfLevels * 5;
}

export default {
    id: 'crush',
    name: 'CRUSH',
    hp: 4,
    color: 'module-color-six',
    category: 'effect',

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const outL = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);
        const ownInL = new Float32Array(bufferSize);
        const ownInR = new Float32Array(bufferSize);
        let rightInputConnected = false;

        // Sample-and-hold state for rate reduction
        let heldSampleL = 0;
        let heldSampleR = 0;
        let sampleCounter = 0;
        const smoothing = -Math.expm1(-1 / (0.008 * sampleRate));
        let pole = NaN;
        let halfLevels = 0;
        let rateReduction = 0;
        let mix = 0;
        let l1 = 0, l2 = 0, r1 = 0, r2 = 0;

        return {
            params: {
                tone: 1,
                bits: 0.5,      // 0-1 (maps to 2-16 bits)
                rate: 0,        // 0-1 (0 = no reduction, 1 = max reduction)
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
                active: 0
            },

            process() {
                const bits = normalized(this.params.bits, 0.5);
                const rate = normalized(this.params.rate, 0);
                const targetMix = normalized(this.params.mix, 0.5);
                const inL = this.inputs.inL;
                const inR = this.inputs.inR;

                // Map bits to actual bit depth (2-16 bits)
                // Lower knob = fewer bits = more crushed
                const bitDepth = 2 + bits * 14;
                const levels = Math.pow(2, bitDepth);
                const targetLevels = levels / 2;

                // Map rate to sample rate reduction factor (1-64x)
                // 0 = no reduction (every sample), 1 = max reduction
                const targetReduction = 1 + rate * 63;

                const tone = normalized(this.params.tone, 1);
                const cutoff = Math.min(sampleRate * 0.45, 150 * 120 ** tone);
                const targetPole = tone === 1 ? 0 : Math.exp(-2 * Math.PI * cutoff / sampleRate);
                if (!Number.isFinite(pole)) {
                    pole = targetPole;
                    halfLevels = targetLevels;
                    rateReduction = targetReduction;
                    mix = targetMix;
                }
                let peakLevel = 0;

                for (let i = 0; i < bufferSize; i++) {
                    const inputL = inL[i];
                    const inputR = rightInputConnected ? inR[i] : inputL;

                    halfLevels += smoothing * (targetLevels - halfLevels);
                    rateReduction += smoothing * (targetReduction - rateReduction);
                    if (Math.abs(targetReduction - rateReduction) < 1e-7) rateReduction = targetReduction;
                    mix += smoothing * (targetMix - mix);

                    // Sample rate reduction (sample-and-hold)
                    sampleCounter++;
                    if (sampleCounter >= rateReduction) {
                        heldSampleL = inputL;
                        heldSampleR = inputR;
                        // Carry the fractional clock phase into the next hold.
                        sampleCounter -= rateReduction;
                    }

                    // Bit depth reduction (quantization)
                    // Scale to levels, round, scale back
                    // Input is ±5V range, normalize to -1 to 1 for quantization
                    const crushedL = quantize(heldSampleL, halfLevels);
                    const crushedR = quantize(heldSampleR, halfLevels);

                    pole += smoothing * (targetPole - pole);
                    if (Math.abs(targetPole - pole) < 1e-8) pole = targetPole;
                    l1 = crushedL + pole * (l1 - crushedL);
                    l2 = l1 + pole * (l2 - l1);
                    r1 = crushedR + pole * (r1 - crushedR);
                    r2 = r1 + pole * (r2 - r1);
                    // Mix dry and wet
                    outL[i] = softLimitVoltage(inputL * (1 - mix) + l2 * mix, 5);
                    outR[i] = softLimitVoltage(inputR * (1 - mix) + r2 * mix, 5);

                    // Track peak for LED
                    peakLevel = Math.max(peakLevel, Math.abs(outL[i]), Math.abs(outR[i]));
                }

                // Update LED (normalized to 0-1)
                this.leds.active = Math.min(1, peakLevel / 5);
            },

            onInputConnected(port) {
                if (port === 'inR') rightInputConnected = true;
            },

            onInputDisconnected(port) {
                if (port === 'inR') rightInputConnected = false;
            },

            reset() {
                heldSampleL = 0;
                heldSampleR = 0;
                sampleCounter = 0;
                pole = NaN;
                l1 = l2 = r1 = r2 = 0;
                ownInL.fill(0);
                ownInR.fill(0);
                outL.fill(0);
                outR.fill(0);
                this.leds.active = 0;
            }
        };
    },

    ui: {
        leds: ['active'],
        knobs: [
            { id: 'bits', label: 'Bits', param: 'bits', min: 0, max: 1, default: 0.5 },
            { id: 'rate', label: 'Rate', param: 'rate', min: 0, max: 1, default: 0 },
            { id: 'tone', label: 'Tone', param: 'tone', min: 0, max: 1, default: 1 },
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
