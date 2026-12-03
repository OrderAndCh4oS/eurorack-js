import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';
import { clamp } from '../../utils/math.js';
import { createSlew } from '../../utils/slew.js';

const DEFAULT_PARAMS = {
    vowel: 0.25,
    resonance: 0.55,
    shift: 0.5,
    drive: 0.25,
    mix: 1,
    quality: 0
};

const VOWEL_TARGETS = [
    [1000, 1400, 2700, 3600], // A
    [500, 2300, 3000, 3800],  // E
    [320, 3200, 3300, 4200],  // I
    [500, 1000, 2600, 3600],  // O
    [320, 800, 2400, 3500]    // U
];
const LOG_VOWEL_TARGETS = VOWEL_TARGETS.map(row => row.map(Math.log));

const BAND_GAINS = [1.0, 0.8, 0.45, 0.25];
const MIN_FORMANT_HZ = 80;
const MAX_FORMANT_HZ = 8000;
const CONTROL_SLEW_MS = 5;
const WET_GAIN = 0.72;
const LIMIT_KNEE_VOLTS = 4.8;
const LIMIT_KNEE_WIDTH = 0.2;

function finite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}

function softLimitVolts(value) {
    const v = finite(value);
    const abs = Math.abs(v);

    if (abs <= LIMIT_KNEE_VOLTS) return v;

    const limited = LIMIT_KNEE_VOLTS + LIMIT_KNEE_WIDTH * Math.tanh((abs - LIMIT_KNEE_VOLTS) / LIMIT_KNEE_WIDTH);
    return Math.sign(v) * limited;
}

export default {
    id: 'formant',
    name: 'FORMANT',
    hp: 4,
    color: 'module-color-ten',
    category: 'filter',
    css: `
        .module-type-formant .jack-row:has(.knob) {
            display: grid;
            grid-template-columns: repeat(2, 29px);
            grid-template-rows: 62px 62px auto;
            gap: 0;
            justify-items: center;
        }
        .module-type-formant .knob-container:has(.knob):nth-child(even) { transform: translateY(31px); }
        .module-type-formant .jack-row:has([data-param="quality"]) {
            align-self: flex-end;
            margin: -30px 2px 0 0;
        }
        .module-type-formant .socket-rows { gap: 4px; }
        .module-type-formant .socket-rows .socket-grid { gap: 0 6px; }
        .module-type-formant .socket-column:last-child .jack-container:last-child { grid-column: 1 / -1; }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const ownAudio = new Float32Array(bufferSize);
        const ownVowelCV = new Float32Array(bufferSize);
        const ownShiftCV = new Float32Array(bufferSize);
        const ownResCV = new Float32Array(bufferSize);
        const inR = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);
        const channels = Array.from({ length: 2 }, () => ({
            ic1: new Float64Array(4), ic2: new Float64Array(4),
            driveFilter: createOversampler2x(), dryDelay: new Float32Array(OVERSAMPLE_LATENCY)
        }));
        let rightConnected = false;
        let dryIndex = 0;
        let studio = 0;
        const qualitySlew = -Math.expm1(-1 / (sampleRate * 0.008));
        const vowelSlew = createSlew({ sampleRate, timeMs: CONTROL_SLEW_MS });
        const shiftSlew = createSlew({ sampleRate, timeMs: CONTROL_SLEW_MS });
        const resonanceSlew = createSlew({ sampleRate, timeMs: CONTROL_SLEW_MS });
        const driveSlew = createSlew({ sampleRate, timeMs: CONTROL_SLEW_MS });
        const mixSlew = createSlew({ sampleRate, timeMs: CONTROL_SLEW_MS });
        const ledDecay = Math.exp(-bufferSize / (sampleRate * 0.1));
        let driveAndMixInitialized = false;
        const cachedA1 = new Float64Array(4);
        const cachedA2 = new Float64Array(4);
        const cachedA3 = new Float64Array(4);
        let cachedDamping = 0;
        let cachedVowel = NaN;
        let cachedShift = NaN;
        let cachedResonance = NaN;
        let cachedStudio = NaN;

        vowelSlew.reset(DEFAULT_PARAMS.vowel);
        shiftSlew.reset(0);
        resonanceSlew.reset(DEFAULT_PARAMS.resonance);
        driveSlew.reset(DEFAULT_PARAMS.drive);
        mixSlew.reset(DEFAULT_PARAMS.mix);

        // Pre-scaled trapezoidal ZDF SVF (Simper) preserves capacitor-equivalent
        // states across frequency and resonance sweeps while matching the
        // constant-0 dB-peak RBJ band-pass response in steady state.
        function processBand({ ic1, ic2 }, input, band, a1, a2, a3) {
            const s1 = ic1[band];
            const s2 = ic2[band];
            const v3 = input - s2;
            const v1 = a1 * s1 + a2 * v3;
            const v2 = s2 + a2 * s1 + a3 * v3;
            const next1 = 2 * v1 - s1;
            const next2 = 2 * v2 - s2;

            if ((!input && Math.abs(v1) < 1e-22 && Math.abs(next1) < 1e-22 && Math.abs(next2) < 1e-22)
                || !Number.isFinite(v1) || !Number.isFinite(next1) || !Number.isFinite(next2)) {
                ic1[band] = 0;
                ic2[band] = 0;
                return 0;
            }

            ic1[band] = next1;
            ic2[band] = next2;
            return v1;
        }

        function drivenInput(channel, dry, gain) {
            const classic = Math.tanh(dry * gain);
            if (studio === 0) return classic;
            const filter = channel.driveFilter;
            const even = filter.up(dry);
            const shaped = filter.down(Math.tanh(even * gain), Math.tanh(filter.odd * gain));
            return classic + studio * (shaped - classic);
        }

        function mixOutput(channel, dry, wet, mix) {
            const delayed = channel.dryDelay[dryIndex];
            channel.dryDelay[dryIndex] = dry;
            const aligned = dry + studio * (delayed - dry);
            return softLimitVolts(5 * (aligned * (1 - mix) + wet * mix));
        }

        return {
            params: { ...DEFAULT_PARAMS },
            inputs: {
                audio: ownAudio, inR,
                vowelCV: ownVowelCV,
                shiftCV: ownShiftCV,
                resCV: ownResCV
            },
            outputs: { out, outR },
            leds: { level: 0 },

            process() {
                const audio = this.inputs.audio;
                const vowelCV = this.inputs.vowelCV;
                const shiftCV = this.inputs.shiftCV;
                const resCV = this.inputs.resCV;
                const vowelKnob = clamp(finite(this.params.vowel, DEFAULT_PARAMS.vowel));
                const resonanceKnob = clamp(finite(this.params.resonance, DEFAULT_PARAMS.resonance));
                const shiftKnob = clamp(finite(this.params.shift, DEFAULT_PARAMS.shift));
                const driveKnob = clamp(finite(this.params.drive, DEFAULT_PARAMS.drive));
                const mixKnob = clamp(finite(this.params.mix, DEFAULT_PARAMS.mix));
                const maxFormantHz = Math.max(MIN_FORMANT_HZ, Math.min(MAX_FORMANT_HZ, sampleRate * 0.45));
                let peak = 0;

                const qualityTarget = Number(this.params.quality === 1);
                // Respect params restored before the first render without an
                // artificial startup ramp, then slew subsequent live changes.
                if (!driveAndMixInitialized) {
                    studio = qualityTarget;
                    driveSlew.reset(driveKnob);
                    mixSlew.reset(mixKnob);
                    driveAndMixInitialized = true;
                }

                for (let i = 0; i < bufferSize; i++) {
                    studio += qualitySlew * (qualityTarget - studio);
                    if (studio !== qualityTarget && Math.abs(studio - qualityTarget) < 1e-7) {
                        studio = qualityTarget;
                        if (studio === 0) {
                            channels[0].driveFilter.reset();
                            channels[1].driveFilter.reset();
                        }
                    }
                    const left = finite(audio[i]) / 5;
                    const right = rightConnected ? finite(inR[i]) / 5 : left;
                    const smoothedDrive = clamp(driveSlew.process(driveKnob));
                    const mix = clamp(mixSlew.process(mixKnob));
                    const driveGain = 0.75 + smoothedDrive * 2.25;
                    const drivenL = drivenInput(channels[0], left, driveGain);
                    const drivenR = drivenInput(channels[1], right, driveGain);
                    const targetVowel = clamp(vowelKnob + finite(vowelCV[i]) / 5);
                    const targetShift = clamp((shiftKnob * 24 - 12) + finite(shiftCV[i]) / 5 * 12, -24, 24);
                    const targetResonance = clamp(resonanceKnob + finite(resCV[i]) / 5);
                    const smoothedVowel = clamp(vowelSlew.process(targetVowel));
                    const smoothedShift = clamp(shiftSlew.process(targetShift), -24, 24);
                    const smoothedResonance = clamp(resonanceSlew.process(targetResonance));
                    if (
                        smoothedVowel !== cachedVowel ||
                        smoothedShift !== cachedShift ||
                        smoothedResonance !== cachedResonance ||
                        studio !== cachedStudio
                    ) {
                        const q = 2 * Math.pow(9, smoothedResonance);
                        const damping = 1 / q;
                        const vowelPosition = smoothedVowel * (VOWEL_TARGETS.length - 1);
                        const vowelIndex = Math.min(VOWEL_TARGETS.length - 2, Math.floor(vowelPosition));
                        const linear = vowelPosition - vowelIndex;
                        const vowelFraction = linear + studio * (linear * linear * (3 - 2 * linear) - linear);
                        const logLower = LOG_VOWEL_TARGETS[vowelIndex];
                        const logUpper = LOG_VOWEL_TARGETS[vowelIndex + 1];
                        const invFraction = 1 - vowelFraction;
                        const shiftRatio = 2 ** (smoothedShift / 12);
                        const piOverSr = Math.PI / sampleRate;
                        for (let band = 0; band < 4; band++) {
                            const baseFrequency = Math.exp(logLower[band] * invFraction + logUpper[band] * vowelFraction);
                            const frequency = clamp(baseFrequency * shiftRatio, MIN_FORMANT_HZ, maxFormantHz);
                            const g = Math.tan(piOverSr * frequency);
                            const a1 = 1 / (1 + g * (g + damping));
                            const a2 = g * a1;
                            cachedA1[band] = a1;
                            cachedA2[band] = a2;
                            cachedA3[band] = g * a2;
                        }
                        cachedDamping = damping;
                        cachedVowel = smoothedVowel;
                        cachedShift = smoothedShift;
                        cachedResonance = smoothedResonance;
                        cachedStudio = studio;
                    }
                    let wetL = 0;
                    let wetR = 0;
                    const scaledL = drivenL * cachedDamping;
                    const scaledR = drivenR * cachedDamping;

                    for (let band = 0; band < 4; band++) {
                        const a1 = cachedA1[band];
                        const a2 = cachedA2[band];
                        const a3 = cachedA3[band];
                        wetL += processBand(channels[0], scaledL, band, a1, a2, a3) * BAND_GAINS[band];
                        wetR += processBand(channels[1], scaledR, band, a1, a2, a3) * BAND_GAINS[band];
                    }

                    const gain = WET_GAIN * (1 - smoothedResonance * 0.12);
                    out[i] = mixOutput(channels[0], left, wetL * gain, mix);
                    outR[i] = mixOutput(channels[1], right, wetR * gain, mix);
                    dryIndex = (dryIndex + 1) % OVERSAMPLE_LATENCY;
                    peak = Math.max(peak, Math.abs(out[i]), Math.abs(outR[i]));
                }

                this.leds.level = Math.max(clamp(peak / 5), this.leds.level * ledDecay);
            },

            onInputConnected(port) { if (port === 'inR') rightConnected = true; },
            onInputDisconnected(port) { if (port === 'inR') rightConnected = false; },
            reset() {
                for (const channel of channels) {
                    channel.ic1.fill(0);
                    channel.ic2.fill(0);
                    channel.driveFilter.reset();
                    channel.dryDelay.fill(0);
                }
                dryIndex = 0;
                studio = Number(this.params.quality === 1);
                outR.fill(0);
                inR.fill(0);
                out.fill(0);
                ownAudio.fill(0);
                ownVowelCV.fill(0);
                ownShiftCV.fill(0);
                ownResCV.fill(0);
                this.leds.level = 0;
                vowelSlew.reset(clamp(finite(this.params.vowel, DEFAULT_PARAMS.vowel)));
                shiftSlew.reset(clamp(finite(this.params.shift, DEFAULT_PARAMS.shift)) * 24 - 12);
                resonanceSlew.reset(clamp(finite(this.params.resonance, DEFAULT_PARAMS.resonance)));
                driveSlew.reset(clamp(finite(this.params.drive, DEFAULT_PARAMS.drive)));
                mixSlew.reset(clamp(finite(this.params.mix, DEFAULT_PARAMS.mix)));
                driveAndMixInitialized = true;
                cachedVowel = NaN;
            }
        };
    },

    ui: {
        socketLayout: {
            className: 'socket-rows',
            columns: [
                { label: 'Audio', columns: 2, ports: ['audio', 'inR', 'out', 'outR'] },
                { label: 'CV', columns: 2, ports: ['vowelCV', 'shiftCV', 'resCV'] }
            ]
        },
        leds: ['level'],
        knobs: [
            { id: 'vowel', label: 'Vowel', param: 'vowel', min: 0, max: 1, default: 0.25 },
            { id: 'resonance', label: 'Res', param: 'resonance', min: 0, max: 1, default: 0.55 },
            { id: 'shift', label: 'Shift', param: 'shift', min: 0, max: 1, default: 0.5 },
            { id: 'drive', label: 'Drive', param: 'drive', min: 0, max: 1, default: 0.25 },
            { id: 'mix', label: 'Mix', param: 'mix', min: 0, max: 1, default: 1 }
        ],
        switches: [{ id: 'quality', param: 'quality', label: 'Studio', default: 0 }],
        inputs: [
            { id: 'audio', label: 'In', port: 'audio', signal: 'audio' },
            { id: 'inR', label: 'In R', port: 'inR', signal: 'audio' },
            { id: 'vowelCV', label: 'Vowel', port: 'vowelCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'shiftCV', label: 'Shift', port: 'shiftCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'resCV', label: 'Res', port: 'resCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } }
        ],
        outputs: [
            { id: 'out', label: 'Out L', port: 'out', signal: 'audio' },
            { id: 'outR', label: 'Out R', port: 'outR', signal: 'audio' }
        ]
    }
};
