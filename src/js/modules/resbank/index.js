import { clamp, expMap } from '../../utils/math.js';
import { softLimitVoltage } from '../../utils/voltage.js';

const MAX_VOICES = 4;
const MAX_MODES = 60;
const TRIGGER_THRESHOLD = 1;
const MIN_FREQUENCY = 20;
const VOICE_COUNTS = [1, 2, 4];

function finite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}

function quiet(value) {
    return Math.abs(value) < 1e-24 ? 0 : value;
}

function voiceCount(param) {
    return VOICE_COUNTS[Math.round(clamp(finite(param), 0, 2))];
}

function modeCount(polyphony) {
    return polyphony === 1 ? 60 : polyphony === 2 ? 28 : 12;
}

function createVoice(sampleRate) {
    const maxDelay = Math.ceil(sampleRate / MIN_FREQUENCY) + 4;
    return {
        active: false,
        frequency: 110,
        modalY1: new Float64Array(MAX_MODES),
        modalY2: new Float64Array(MAX_MODES),
        modalA1: new Float64Array(MAX_MODES),
        modalA2: new Float64Array(MAX_MODES),
        modalDrive: new Float64Array(MAX_MODES),
        modalStrike: new Float64Array(MAX_MODES),
        previousInput: 0,
        twoSamplesAgo: 0,
        modalCount: 0,
        delays: Array.from({ length: 4 }, () => new Float32Array(maxDelay)),
        writes: new Int32Array(4),
        losses: new Float64Array(4),
        dispersions: new Float64Array(4),
        stringRatios: new Float64Array(4),
        outOdd: 0,
        outEven: 0,
        lastEnergy: 0,
        coeffFrequency: NaN,
        coeffStructure: NaN,
        coeffBrightness: NaN,
        coeffDamping: NaN,
        coeffPosition: NaN,
        coeffResolution: 0
    };
}

function clearVoice(voice) {
    voice.active = false;
    voice.frequency = 110;
    voice.modalY1.fill(0);
    voice.modalY2.fill(0);
    voice.modalA1.fill(0);
    voice.modalA2.fill(0);
    voice.previousInput = 0;
    voice.twoSamplesAgo = 0;
    voice.modalCount = 0;
    voice.delays.forEach(delay => delay.fill(0));
    voice.writes.fill(0);
    voice.losses.fill(0);
    voice.dispersions.fill(0);
    voice.outOdd = 0;
    voice.outEven = 0;
    voice.lastEnergy = 0;
    voice.coeffFrequency = NaN;
    voice.coeffStructure = NaN;
    voice.coeffBrightness = NaN;
    voice.coeffDamping = NaN;
    voice.coeffPosition = NaN;
    voice.coeffResolution = 0;
}

function readDelay(buffer, writeIndex, delaySamples) {
    let position = writeIndex - delaySamples;
    while (position < 0) position += buffer.length;
    const index = Math.floor(position) % buffer.length;
    const next = (index + 1) % buffer.length;
    const fraction = position - Math.floor(position);
    return buffer[index] + (buffer[next] - buffer[index]) * fraction;
}

function ensureModalCoefficients(voice, sampleRate, frequency, structure, brightness, damping, position, resolution) {
    if (
        voice.coeffResolution === resolution &&
        voice.coeffFrequency === frequency &&
        voice.coeffStructure === structure &&
        voice.coeffBrightness === brightness &&
        voice.coeffDamping === damping &&
        voice.coeffPosition === position
    ) {
        return voice.modalCount;
    }
    voice.coeffFrequency = frequency;
    voice.coeffStructure = structure;
    voice.coeffBrightness = brightness;
    voice.coeffDamping = damping;
    voice.coeffPosition = position;
    voice.coeffResolution = resolution;
    voice.modalCount = modalCoefficients(voice, sampleRate, frequency, structure, brightness, damping, position, resolution);
    return voice.modalCount;
}

function modalCoefficients(voice, sampleRate, frequency, structure, brightness, damping, position, resolution) {
    const decaySeconds = 0.08 * (125 ** clamp(damping));
    let count = 0;
    for (let mode = 0; mode < resolution; mode++) {
        const harmonic = mode + 1;
        const bend = (structure - 0.5) * harmonic * harmonic * 0.035;
        const ratio = Math.max(0.5, harmonic + bend);
        const partial = frequency * ratio;
        if (partial >= sampleRate * 0.45) break;
        const highLoss = 1 + mode * (1 - brightness) * 0.08;
        const radius = Math.exp(-1 / Math.max(1, decaySeconds * sampleRate / highLoss));
        const angle = 2 * Math.PI * partial / sampleRate;
        voice.modalA1[mode] = 2 * radius * Math.cos(angle);
        voice.modalA2[mode] = -(radius * radius);
        const pickup = Math.sin(Math.PI * harmonic * clamp(position, 0.02, 0.98));
        const weight = pickup * (0.15 + brightness * 0.85) ** (mode * 0.12) / Math.sqrt(resolution);
        // Normalize the external band-pass drive as decay varies. A strike excites
        // a decaying sinusoid with this pickup weight regardless of its frequency.
        voice.modalDrive[mode] = weight * (1 - radius * radius) * 0.5;
        voice.modalStrike[mode] = weight * Math.sin(angle);
        count++;
    }
    return count;
}

function processModal(voice, input, strike, listening, energyDecay) {
    let odd = 0;
    let even = 0;
    const difference = input - voice.twoSamplesAgo;
    voice.twoSamplesAgo = voice.previousInput;
    voice.previousInput = input;
    for (let mode = 0; mode < voice.modalCount; mode++) {
        const y = quiet(finite(
            voice.modalA1[mode] * voice.modalY1[mode] +
            voice.modalA2[mode] * voice.modalY2[mode] + difference * voice.modalDrive[mode] +
            (strike ? voice.modalStrike[mode] : 0)
        ));
        voice.modalY2[mode] = voice.modalY1[mode];
        voice.modalY1[mode] = y;
        if (mode % 2 === 0) odd += y;
        else even += y;
    }
    voice.lastEnergy = quiet(voice.lastEnergy * energyDecay + (odd * odd + even * even) * (1 - energyDecay));
    if (!listening && voice.lastEnergy < 1e-10) voice.active = false;
    voice.outOdd = odd;
    voice.outEven = even;
}

function processStrings(voice, input, sampleRate, structure, brightness, damping, position, sympathetic, energyDecay) {
    const strings = sympathetic ? 4 : 1;
    const invSqrtStrings = sympathetic ? 0.5 : 1;
    const ratios = voice.stringRatios;
    ratios[0] = 1;
    if (sympathetic) {
        ratios[1] = 1.5 + structure * 0.5;
        ratios[2] = 2 + structure;
        ratios[3] = 3 + structure * 2;
    }
    let left = 0;
    let right = 0;
    for (let index = 0; index < strings; index++) {
        const frequency = clamp(voice.frequency * ratios[index], MIN_FREQUENCY, sampleRate * 0.4);
        const buffer = voice.delays[index];
        const delay = clamp(sampleRate / frequency, 2, buffer.length - 2);
        const writeIndex = voice.writes[index];
        let delayed = readDelay(buffer, writeIndex, delay);

        if (!sympathetic) {
            const dispersion = (structure - 0.5) * 0.75;
            const allpass = quiet(-dispersion * delayed + voice.dispersions[index]);
            voice.dispersions[index] = quiet(delayed + dispersion * allpass);
            delayed = allpass;
        }

        const lossCutoff = 0.03 + brightness * 0.45;
        voice.losses[index] = quiet(voice.losses[index] + (delayed - voice.losses[index]) * lossCutoff);
        const feedback = 0.86 + clamp(damping) * 0.135;
        const coupled = sympathetic && index > 0 ? left * (0.01 + position * 0.025) : 0;
        const excitation = index === 0 ? input : input * 0.15;
        buffer[writeIndex] = quiet(softLimitVoltage(excitation * 0.35 + voice.losses[index] * feedback + coupled, 5) / 5);
        voice.writes[index] = (writeIndex + 1) % buffer.length;

        const pickupOffset = clamp(delay * (0.15 + position * 0.7), 1, buffer.length - 2);
        const pickup = readDelay(buffer, voice.writes[index], pickupOffset);
        left += delayed * invSqrtStrings;
        right += (delayed - pickup * 0.7) * invSqrtStrings;
    }
    voice.lastEnergy = quiet(voice.lastEnergy * energyDecay + (left * left + right * right) * (1 - energyDecay));
    voice.outOdd = left;
    voice.outEven = right;
}

export default {
    id: 'resbank',
    name: 'RESBANK',
    hp: 10,
    color: 'module-color-three',
    category: 'filter',

    css: `
        .module-type-resbank .jack-row:has(.knob) {
            display: grid;
            grid-template-columns: repeat(2, 32px 20px);
            gap: 4px 10px;
        }
        .module-type-resbank .module-content {
            min-height: 0;
            gap: 3px;
            overflow: hidden;
        }
        .resbank-sockets {
            display: grid;
            grid-template-columns: auto 1fr auto;
            align-items: flex-start;
            gap: 3px;
            flex-shrink: 0;
        }
        .resbank-sockets .socket-grid {
            gap: 3px 10px;
        }
        .module-type-resbank .button-bank { gap: 4px; }
        .resbank-sockets .jack-container {
            min-width: 0;
            width: auto;
        }
        .resbank-sockets .jack {
            width: 22px;
            height: 22px;
        }
        .resbank-sockets .jack-label {
            font-size: 5px;
            white-space: nowrap;
        }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const vOct = new Float32Array(bufferSize);
        const frequencyNormal = Math.fround(1 / 12);
        const frequencyCv = new Float32Array(bufferSize).fill(frequencyNormal);
        const structureCv = new Float32Array(bufferSize);
        const brightnessCv = new Float32Array(bufferSize);
        const dampingCv = new Float32Array(bufferSize);
        const positionCv = new Float32Array(bufferSize);
        const strum = new Float32Array(bufferSize);
        const audio = new Float32Array(bufferSize);
        const mix = new Float32Array(bufferSize);
        const odd = new Float32Array(bufferSize);
        const even = new Float32Array(bufferSize);
        const voices = Array.from({ length: MAX_VOICES }, () => createVoice(sampleRate));
        let previousModel = 0, previousPolyphony = 1;
        let activeVoice = -1;
        let lastStrum = 0;
        let lastPitch = 0;
        let pitchInitialized = false;
        let lastAudio = 0;
        let externalBias = 0;
        const biasRate = 1 - Math.exp(-2 * Math.PI * 7 / sampleRate);
        const energyDecay = Math.exp(-1 / (sampleRate * (1 / (44100 * -Math.log(0.999)))));
        let noiseState = 0x13579bdf;
        const excitationDuration = Math.max(1, Math.round(sampleRate * 0.004));
        let excitationSamples = 0;
        let excitationVoice = 0;
        let audioConnected = false;
        let strumConnected = false;

        function random() {
            noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
            return noiseState / 0xffffffff * 2 - 1;
        }

        function allocate(frequency, polyphony, model) {
            activeVoice = (activeVoice + 1) % polyphony;
            const voice = voices[activeVoice];
            voice.active = true;
            voice.frequency = frequency;
            voice.lastEnergy = Math.max(voice.lastEnergy, 1e-5);
            voice.coeffResolution = 0;
            voice.modalCount = 0;
            excitationVoice = activeVoice;
            excitationSamples = model !== 0 && !audioConnected ? excitationDuration : 0;
        }

        return {
            params: {
                frequency: 0.45,
                frequencyAmt: 0,
                structure: 0.35,
                structureAmt: 0,
                brightness: 0.6,
                brightnessAmt: 0,
                damping: 0.45,
                dampingAmt: 0,
                position: 0.35,
                positionAmt: 0,
                model: 0,
                polyphony: 0
            },
            inputs: { vOct, frequencyCv, structureCv, brightnessCv, dampingCv, positionCv, strum, audio },
            outputs: { mix, odd, even },
            leds: { model: 0, voice: 0 },

            process() {
                const model = Math.round(clamp(finite(this.params.model), 0, 2));
                const polyphony = voiceCount(this.params.polyphony);
                const resolution = modeCount(polyphony);
                if (model !== previousModel || polyphony !== previousPolyphony) {
                    for (let index = 0; index < MAX_VOICES; index++) {
                        const voice = voices[index];
                        if (index >= polyphony) {
                            if (voice.active) clearVoice(voice);
                        } else if (model !== previousModel) {
                            const frequency = voice.frequency;
                            const active = voice.active;
                            clearVoice(voice);
                            voice.frequency = frequency;
                            voice.active = active;
                        } else if (resolution < modeCount(previousPolyphony)) {
                            voice.modalY1.fill(0, resolution);
                            voice.modalY2.fill(0, resolution);
                        }
                    }
                    if (model !== previousModel || excitationVoice >= polyphony) excitationSamples = 0;
                    activeVoice = Math.min(activeVoice, polyphony - 1);
                    excitationVoice = Math.min(excitationVoice, polyphony - 1);
                    previousModel = model;
                    previousPolyphony = polyphony;
                }
                const structure = clamp(finite(this.params.structure, 0.35) +
                    finite(this.inputs.structureCv[0]) / 5 * clamp(finite(this.params.structureAmt), -1, 1));
                const brightness = clamp(finite(this.params.brightness, 0.6) +
                    finite(this.inputs.brightnessCv[0]) / 5 * clamp(finite(this.params.brightnessAmt), -1, 1));
                const damping = clamp(finite(this.params.damping, 0.45) +
                    finite(this.inputs.dampingCv[0]) / 5 * clamp(finite(this.params.dampingAmt), -1, 1));
                const position = clamp(finite(this.params.position, 0.35) +
                    finite(this.inputs.positionCv[0]) / 5 * clamp(finite(this.params.positionAmt), -1, 1));

                const base = expMap(clamp(finite(this.params.frequency, 0.45)), 16.35, 523.25);
                if (model === 0) {
                    for (let voiceIndex = 0; voiceIndex < polyphony; voiceIndex++) {
                        const voice = voices[voiceIndex];
                        if (!voice.active) continue;
                        ensureModalCoefficients(
                            voice, sampleRate, voice.frequency, structure, brightness, damping, position, resolution
                        );
                    }
                }

                for (let i = 0; i < bufferSize; i++) {
                    const pitchCv = finite(this.inputs.vOct[i]);
                    const fineCv = finite(this.inputs.frequencyCv[i], frequencyNormal) * clamp(finite(this.params.frequencyAmt), -1, 1);
                    const frequency = clamp(base * 2 ** clamp(pitchCv + fineCv, -8, 8), MIN_FREQUENCY, sampleRate * 0.4);
                    const strumValue = finite(this.inputs.strum[i]);
                    const rising = strumValue >= TRIGGER_THRESHOLD && lastStrum < TRIGGER_THRESHOLD;
                    const pitchStep = pitchInitialized && !strumConnected &&
                        Math.abs(pitchCv - lastPitch) >= 1 / 24;
                    const input = audioConnected ? finite(this.inputs.audio[i]) : 0;
                    const audioTransient = !strumConnected && audioConnected &&
                        Math.abs(input) > 0.5 && Math.abs(lastAudio) <= 0.5;
                    const strumNow = rising || pitchStep || audioTransient;
                    if (strumNow) {
                        allocate(frequency, polyphony, model);
                        if (model === 0) {
                            const voice = voices[activeVoice];
                            ensureModalCoefficients(
                                voice, sampleRate, voice.frequency, structure, brightness, damping, position, resolution
                            );
                        }
                    }
                    lastStrum = strumValue;
                    lastPitch = pitchCv;
                    pitchInitialized = true;
                    lastAudio = input;

                    // The modal drive already differentiates its input. Reject steady external
                    // bias before exciting a string so the delay cannot recirculate it.
                    externalBias = quiet(externalBias + biasRate * (input - externalBias));
                    let excitation = model === 0 ? input : input - externalBias;
                    if (excitationSamples > 0) {
                        if (model !== 0 && !audioConnected) {
                            excitation = random() * (excitationSamples / excitationDuration) * 1.2;
                        }
                        excitationSamples--;
                    }

                    const invSqrtPoly = 1 / Math.sqrt(polyphony);
                    let oddSample = 0;
                    let evenSample = 0;
                    for (let voiceIndex = 0; voiceIndex < polyphony; voiceIndex++) {
                        const voice = voices[voiceIndex];
                        if (!voice.active) continue;
                        const voiceInput = voiceIndex === excitationVoice ? excitation : 0;
                        if (model === 0) {
                            const selected = voiceIndex === excitationVoice;
                            processModal(voice, voiceInput,
                                selected && !audioConnected && strumNow, selected && audioConnected, energyDecay);
                        } else {
                            processStrings(
                                voice, voiceInput, sampleRate, structure, brightness, damping, position, model === 1, energyDecay
                            );
                        }
                        oddSample += voice.outOdd * invSqrtPoly;
                        evenSample += voice.outEven * invSqrtPoly;
                    }

                    odd[i] = softLimitVoltage(oddSample * 4, 5);
                    even[i] = softLimitVoltage(evenSample * 4, 5);
                    mix[i] = softLimitVoltage((oddSample + evenSample) * 3, 5);
                }

                this.leds.model = model / 2;
                this.leds.voice = activeVoice < 0 ? 0 : (activeVoice + 1) / polyphony;
            },

            onInputConnected(port) {
                if (port === 'audio') audioConnected = true;
                else if (port === 'strum') strumConnected = true;
            },

            onInputDisconnected(port) {
                if (port === 'audio') audioConnected = false;
                else if (port === 'strum') strumConnected = false;
            },

            getVoiceFrequencies() {
                return voices.map(voice => voice.frequency);
            },

            getActiveVoiceCount() {
                return voices.filter(voice => voice.active).length;
            },

            reset() {
                voices.forEach(clearVoice);
                previousModel = 0; previousPolyphony = 1;
                activeVoice = -1;
                lastStrum = 0;
                lastPitch = 0;
                pitchInitialized = false;
                lastAudio = 0;
                externalBias = 0;
                noiseState = 0x13579bdf;
                excitationSamples = 0;
                excitationVoice = 0;
                vOct.fill(0);
                frequencyCv.fill(frequencyNormal);
                structureCv.fill(0);
                brightnessCv.fill(0);
                dampingCv.fill(0);
                positionCv.fill(0);
                strum.fill(0);
                audio.fill(0);
                mix.fill(0);
                odd.fill(0);
                even.fill(0);
                this.leds.model = 0;
                this.leds.voice = 0;
            }
        };
    },

    ui: {
        leds: ['model', 'voice'],
        knobs: [
            { id: 'frequency', label: 'Freq', param: 'frequency', min: 0, max: 1, default: 0.45 },
            { id: 'frequencyAmt', label: 'FM', param: 'frequencyAmt', min: -1, max: 1, default: 0, small: true },
            { id: 'structure', label: 'Struct', param: 'structure', min: 0, max: 1, default: 0.35 },
            { id: 'structureAmt', label: 'S CV', param: 'structureAmt', min: -1, max: 1, default: 0, small: true },
            { id: 'brightness', label: 'Bright', param: 'brightness', min: 0, max: 1, default: 0.6 },
            { id: 'brightnessAmt', label: 'B CV', param: 'brightnessAmt', min: -1, max: 1, default: 0, small: true },
            { id: 'damping', label: 'Damp', param: 'damping', min: 0, max: 1, default: 0.45 },
            { id: 'dampingAmt', label: 'D CV', param: 'dampingAmt', min: -1, max: 1, default: 0, small: true },
            { id: 'position', label: 'Pos', param: 'position', min: 0, max: 1, default: 0.35 },
            { id: 'positionAmt', label: 'P CV', param: 'positionAmt', min: -1, max: 1, default: 0, small: true }
        ],
        buttons: [
            { id: 'model', label: 'Model', param: 'model', values: [0, 1, 2], default: 0 },
            { id: 'polyphony', label: 'Poly', param: 'polyphony', values: [0, 1, 2], default: 0 }
        ],
        inputs: [
            { id: 'vOct', label: 'V/Oct', port: 'vOct', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'frequencyCv', label: 'Freq', port: 'frequencyCv', signal: 'cv', voltage: { min: -5, max: 5, normal: Math.fround(1 / 12) } },
            { id: 'structureCv', label: 'Struct', port: 'structureCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'brightnessCv', label: 'Bright', port: 'brightnessCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'dampingCv', label: 'Damp', port: 'dampingCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'positionCv', label: 'Pos', port: 'positionCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'strum', label: 'Strum', port: 'strum', signal: 'trigger' },
            { id: 'audio', label: 'In', port: 'audio', signal: 'audio' }
        ],
        outputs: [
            { id: 'mix', label: 'Mix', port: 'mix', signal: 'audio' },
            { id: 'odd', label: 'Odd', port: 'odd', signal: 'audio' },
            { id: 'even', label: 'Even', port: 'even', signal: 'audio' }
        ],
        socketLayout: {
            label: 'I/O',
            className: 'resbank-sockets',
            columns: [
                { label: 'Out', ports: ['mix', 'odd', 'even'], columns: 1 },
                {
                    label: 'CV',
                    ports: ['vOct', 'frequencyCv', 'structureCv', 'brightnessCv', 'dampingCv', 'positionCv'],
                    columns: 3
                },
                { label: 'Excite', ports: ['strum', 'audio'], columns: 1 }
            ]
        }
    }
};
