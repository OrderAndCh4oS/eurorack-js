/**
 * PLUCK - Four-voice plucked string voice
 *
 * Inspired by 2hp Pluck's Karplus-Strong voice contract:
 * trigger-created four-voice overlap, 1V/oct pitch, sampled damp/decay,
 * and 10Vpp audio output. The position control is an app adaptation from
 * extended Karplus-Strong / Rings-style pick-position controls.
 */

import { createOversampler2x } from '../../utils/oversampling.js';
import { createSlew } from '../../utils/slew.js';
import { clamp } from '../../utils/math.js';
import { createLinearCircularReader } from '../../utils/interpolation.js';

const VOICE_COUNT = 4;
const PITCH_MIN_HZ = 55;
const PITCH_OCTAVES = 5;
const MIN_FREQ_HZ = 20;
const QUIET_THRESHOLD = 1e-5;
const QUIET_SECONDS = 4096 / 44100;
const MAX_VOCT = 8;
const MIN_VOCT = -8;
const REFERENCE_SAMPLE_RATE = 44100;

function nextPowerOfTwo(value) {
    let size = 1;
    while (size < value) size *= 2;
    return size;
}

function safeFinite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}

function paramWithBipolarCv(param, cv) {
    return clamp(safeFinite(param) + safeFinite(cv) / 5, 0, 1);
}

function pitchToFrequency(pitch, vOct, sampleRate) {
    const base = PITCH_MIN_HZ * Math.pow(2, clamp(safeFinite(pitch), 0, 1) * PITCH_OCTAVES);
    const octaveOffset = clamp(safeFinite(vOct), MIN_VOCT, MAX_VOCT);
    return clamp(base * Math.pow(2, octaveOffset), MIN_FREQ_HZ, sampleRate * 0.25);
}

function decayToSeconds(decay) {
    return 0.04 * Math.pow(300, clamp(decay, 0, 1));
}

function coefficientAtSampleRate(referenceCoefficient, sampleRate) {
    return 1 - Math.pow(1 - referenceCoefficient, REFERENCE_SAMPLE_RATE / sampleRate);
}

function createVoice(delayBufferSize) {
    const buffer = new Float32Array(delayBufferSize);
    const readBuffer = createLinearCircularReader(buffer);
    const bridge = new Float32Array(delayBufferSize);
    return {
        bowed: false,
        bridge,
        readBridge: createLinearCircularReader(bridge),
        bridgeLoss: 0, bowWrite: 0, bowSpeed: 0,
        active: false,
        buffer,
        readBuffer,
        writeIndex: 0,
        delaySamples: 0,
        frequency: 0,
        decay: 0,
        decaySeconds: 0,
        damp: 0,
        position: 0.5,
        loopGain: 0,
        dampingCoeff: 0,
        dampingState: 0,
        energy: 0,
        quietSamples: 0,
        ageSamples: 0
    };
}

export default {
    id: 'pluck',
    name: 'PLUCK',
    hp: 4,
    color: 'module-color-eight',
    category: 'voice',
    css: `
        .module-type-pluck .module-content { gap: 4px; }
        .module-type-pluck .jack-row:has(.knob-container) {
            display: grid;
            grid-template-columns: repeat(2, 24px);
            justify-content: center;
            column-gap: 10px;
            width: 100%;
        }
        .module-type-pluck .knob { width: 24px; height: 24px; }
        .module-type-pluck .socket-split { justify-content: center; }
        .module-type-pluck .socket-grid { gap: 3px; }
        .module-type-pluck .socket-grid .jack { width: 21px; height: 21px; }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const leds = { active: 0 };
        const delayBufferSize = nextPowerOfTwo(Math.ceil(2 * sampleRate / MIN_FREQ_HZ) + 8);
        const voices = Array.from({ length: VOICE_COUNT }, () => createVoice(delayBufferSize));
        const ownTrigger = new Float32Array(bufferSize);
        const ownVOct = new Float32Array(bufferSize);
        const ownDecayCV = new Float32Array(bufferSize);
        const ownDampCV = new Float32Array(bufferSize);
        const ownPositionCV = new Float32Array(bufferSize);

        const pressureCV = new Float32Array(bufferSize);
        const bowOutput = createOversampler2x();
        const pressureSlew = createSlew({ sampleRate, timeMs: 8 });
        const bowAttack = 1 - Math.exp(-1 / (2 * sampleRate * 0.012));
        let lastTrigger = 0;
        let nextVoiceIndex = 0;
        let latestVoiceIndex = -1;
        let noiseSeed = 0x1234abcd;
        let bowDC = 0;
        let bowFilterSamples = 0;
        const bowDCStep = 1 - Math.exp(-2 * Math.PI * 7 / sampleRate);
        let dcX1 = 0;
        let dcY1 = 0;

        const ledDecay = Math.exp(-bufferSize / (sampleRate * 0.18));
        const dcBlockPole = Math.pow(0.995, REFERENCE_SAMPLE_RATE / sampleRate);
        const energyRelease = Math.pow(0.9995, REFERENCE_SAMPLE_RATE / sampleRate);
        const quietSamplesRequired = Math.round(sampleRate * QUIET_SECONDS);

        function randomBipolar() {
            noiseSeed = (noiseSeed * 1664525 + 1013904223) >>> 0;
            return noiseSeed / 0x80000000 - 1;
        }

        function setVoicePitch(voice, frequency) {
            voice.frequency = clamp(safeFinite(frequency, PITCH_MIN_HZ), MIN_FREQ_HZ, sampleRate * 0.25);
            voice.delaySamples = clamp(sampleRate / voice.frequency, 2.5, delayBufferSize - 4);
            voice.loopGain = clamp(
                Math.exp(-voice.delaySamples / (voice.decaySeconds * sampleRate)),
                0,
                0.99995
            );
        }

        function readDelay(voice, delaySamples) {
            return voice.readBuffer(voice.writeIndex - delaySamples);
        }

        function deactivateVoice(voice) {
            voice.active = false;
            voice.buffer.fill(0);
            voice.writeIndex = 0;
            voice.delaySamples = 0;
            voice.frequency = 0;
            voice.energy = 0;
            voice.quietSamples = 0;
            voice.ageSamples = 0;
            voice.dampingState = 0;
        }

        function triggerVoice(params, vOct, decayCV, dampCV, positionCV, bowed) {
            const voice = voices[nextVoiceIndex];

            voice.buffer.fill(0);
            voice.bowed = bowed;
            if (bowed) {
                voice.bridge.fill(0);
                voice.bridgeLoss = voice.bowWrite = voice.bowSpeed = 0;
            }
            voice.active = true;
            voice.decay = paramWithBipolarCv(params.decay, decayCV);
            voice.decaySeconds = decayToSeconds(voice.decay);
            voice.damp = paramWithBipolarCv(params.damp, dampCV);
            voice.position = clamp(paramWithBipolarCv(params.position, positionCV), 0.02, 0.98);
            const referenceDampingCoeff = 0.035 + Math.pow(voice.damp, 1.45) * 0.89;
            voice.dampingCoeff = coefficientAtSampleRate(referenceDampingCoeff, sampleRate);
            voice.dampingState = 0;
            voice.energy = 1;
            voice.quietSamples = 0;
            voice.ageSamples = 0;

            setVoicePitch(voice, pitchToFrequency(params.pitch, vOct, sampleRate));

            const excitationLength = Math.min(delayBufferSize - 4, Math.ceil(voice.delaySamples) + 2);
            const pickOffset = Math.max(1, Math.floor(excitationLength * voice.position));
            const referenceExcitationCoeff = 0.045 + Math.pow(voice.damp, 1.35) * 0.82;
            const excitationCoeff = coefficientAtSampleRate(referenceExcitationCoeff, sampleRate);
            const amplitude = 0.42 + voice.damp * 0.16;
            let excitationState = 0;

            for (let i = 0; !bowed && i < excitationLength; i++) {
                excitationState += excitationCoeff * (randomBipolar() - excitationState);
                const pickTap = i >= pickOffset ? voice.buffer[i - pickOffset] : 0;
                const envelope = Math.sin(Math.PI * (i + 0.5) / excitationLength);
                voice.buffer[i] = (excitationState - pickTap * 0.55) * envelope * amplitude;
            }

            voice.writeIndex = excitationLength & (delayBufferSize - 1);
            latestVoiceIndex = nextVoiceIndex;
            nextVoiceIndex = (nextVoiceIndex + 1) % VOICE_COUNT;
        }

        // Two inverted reflections give one period per round trip. The stick/slip
        // term uses relative junction velocity (Smith/STK bowed-string model).
        function bowSample(voice, pressure, touching) {
            const bridgeLength = voice.delaySamples * voice.position;
            const loss = 0.33 + voice.damp * 0.55;
            const filterDelay = (1 - loss) / loss;
            const bridgeWave = voice.readBridge(voice.bowWrite - Math.max(1, bridgeLength * 2 - filterDelay));
            voice.bridgeLoss += loss * (bridgeWave - voice.bridgeLoss);
            const fromBridge = -voice.bridgeLoss;
            const fromNut = -voice.readBuffer(voice.bowWrite - Math.max(1, (voice.delaySamples - bridgeLength) * 2));
            voice.bowSpeed += bowAttack * ((touching ? 0.05 + pressure * 0.28 : 0) - voice.bowSpeed);
            const relative = voice.bowSpeed - (fromNut + fromBridge);
            const slope = 14 - 10 * pressure;
            const scaled = 0.75 + Math.abs(relative) * slope;
            const friction = touching && pressure > 0 ? Math.min(1, 1 / (scaled ** 4)) : 0;
            const force = relative * friction;
            const lossPerLeg = touching ? 0.996 : Math.sqrt(voice.loopGain);
            voice.buffer[voice.bowWrite] = (fromBridge + force) * lossPerLeg;
            voice.bridge[voice.bowWrite] = (fromNut + force) * lossPerLeg;
            voice.bowWrite = (voice.bowWrite + 1) & (delayBufferSize - 1);
            return voice.bridgeLoss * 1.6;
        }

        function processVoice(voice, voiceIndex, params, vOct) {
            if (!voice.active) return 0;

            if (voiceIndex === latestVoiceIndex) {
                setVoicePitch(voice, pitchToFrequency(params.pitch, vOct, sampleRate));
            }

            const main = readDelay(voice, voice.delaySamples);
            const tapDelay = clamp(voice.delaySamples * voice.position, 1.5, voice.delaySamples - 1);
            const positionTap = readDelay(voice, tapDelay);
            const bridgeTap = readDelay(voice, clamp(voice.delaySamples * 0.5, 1.5, voice.delaySamples - 1));

            voice.dampingState += voice.dampingCoeff * (main - voice.dampingState);
            const feedback = voice.dampingState * voice.loopGain;
            voice.buffer[voice.writeIndex] = safeFinite(feedback);
            voice.writeIndex = (voice.writeIndex + 1) & (delayBufferSize - 1);

            const positionColor = main - positionTap * 0.42;
            const bodyColor = positionColor * 0.82 + bridgeTap * 0.18;
            const sample = safeFinite(bodyColor);

            voice.energy = Math.max(Math.abs(sample), voice.energy * energyRelease);
            voice.quietSamples = voice.energy < QUIET_THRESHOLD ? voice.quietSamples + 1 : 0;
            voice.ageSamples++;

            if (voice.quietSamples > quietSamplesRequired || voice.ageSamples > sampleRate * 30) {
                deactivateVoice(voice);
            }

            return sample;
        }

        return {
            params: {
                pitch: 0.4,
                decay: 0.65,
                damp: 0.65,
                position: 0.35, mode: 0, pressure: 0.55
            },

            inputs: {
                trigger: ownTrigger,
                vOct: ownVOct,
                decayCV: ownDecayCV,
                dampCV: ownDampCV,
                positionCV: ownPositionCV, pressureCV
            },

            outputs: { out },
            leds,

            process() {
                const trigger = this.inputs.trigger;
                const vOct = this.inputs.vOct;
                const decayCV = this.inputs.decayCV;
                const dampCV = this.inputs.dampCV;
                const positionCV = this.inputs.positionCV;
                const params = this.params;
                const bowMode = params.mode >= 0.5;
                let peak = 0;

                for (let i = 0; i < bufferSize; i++) {
                    const trig = safeFinite(trigger[i]);
                    if (trig >= 1 && lastTrigger < 1) {
                        triggerVoice(params, vOct[i], decayCV[i], dampCV[i], positionCV[i], bowMode);
                    }
                    lastTrigger = trig;

                    const pressure = pressureSlew.process(paramWithBipolarCv(params.pressure, pressureCV[i]));
                    let even = 0, odd = 0, mix = 0;
                    for (let voiceIndex = 0; voiceIndex < VOICE_COUNT; voiceIndex++) {
                        const voice = voices[voiceIndex];
                        if (!voice.active) continue;
                        if (!voice.bowed) {
                            mix += processVoice(voice, voiceIndex, params, vOct[i]);
                            continue;
                        }
                        const newest = voiceIndex === latestVoiceIndex;
                        const touching = newest && bowMode && trig >= 1 && pressure > 0.00001;
                        if (newest) setVoicePitch(voice, pitchToFrequency(params.pitch, vOct[i], sampleRate));
                        even += bowSample(voice, pressure, touching);
                        const sample = bowSample(voice, pressure, touching);
                        odd += sample;
                        voice.energy = Math.max(Math.abs(sample), voice.energy * energyRelease);
                        voice.quietSamples = !touching && voice.energy < QUIET_THRESHOLD ? voice.quietSamples + 1 : 0;
                        if (voice.quietSamples > quietSamplesRequired) deactivateVoice(voice);
                    }
                    let bow = 0;
                    if (even !== 0 || odd !== 0) bowFilterSamples = 32;
                    if (bowFilterSamples > 0) {
                        bow = bowOutput.down(4.75 * Math.tanh(0.72 * even), 4.75 * Math.tanh(0.72 * odd));
                        bowFilterSamples--;
                    }
                    bowDC += bowDCStep * (bow - bowDC);

                    const dcBlocked = mix - dcX1 + dcBlockPole * dcY1;
                    dcX1 = mix;
                    dcY1 = dcBlocked;

                    const sample = clamp(5 * Math.tanh(dcBlocked * 0.72) + bow - bowDC, -5, 5);
                    out[i] = safeFinite(sample);
                    peak = Math.max(peak, Math.abs(out[i]));
                }

                leds.active = clamp(Math.max(peak / 5, leds.active * ledDecay), 0, 1);
            },

            reset() {
                out.fill(0);
                voices.forEach(deactivateVoice);
                bowOutput.reset(); pressureSlew.reset(); pressureCV.fill(0);
                lastTrigger = 0;
                nextVoiceIndex = 0;
                latestVoiceIndex = -1;
                noiseSeed = 0x1234abcd;
                bowDC = bowFilterSamples = 0;
                dcX1 = 0;
                dcY1 = 0;
                ownTrigger.fill(0);
                ownVOct.fill(0);
                ownDecayCV.fill(0);
                ownDampCV.fill(0);
                ownPositionCV.fill(0);
                leds.active = 0;
            },

            getDebugState() {
                return {
                    activeVoiceCount: voices.filter(voice => voice.active).length,
                    latestVoiceIndex,
                    nextVoiceIndex,
                    voices: voices.map(voice => ({
                        active: voice.active,
                        frequency: voice.frequency,
                        delaySamples: voice.delaySamples,
                        decay: voice.decay,
                        damp: voice.damp,
                        position: voice.position,
                        energy: voice.energy,
                        ageSamples: voice.ageSamples
                    }))
                };
            }
        };
    },

    ui: {
        socketLayout: {
            label: 'I/O',
            columns: [{ columns: 2, ports: ['vOct', 'decayCV', 'dampCV', 'positionCV', 'pressureCV', 'trigger', 'out'] }]
        },
        leds: ['active'],
        knobs: [
            { id: 'pitch', label: 'Pitch', param: 'pitch', min: 0, max: 1, default: 0.4 },
            { id: 'decay', label: 'Decay', param: 'decay', min: 0, max: 1, default: 0.65 },
            { id: 'damp', label: 'Damp', param: 'damp', min: 0, max: 1, default: 0.65 },
            { id: 'position', label: 'Pos', param: 'position', min: 0, max: 1, default: 0.35 },
            { id: 'pressure', label: 'Press', param: 'pressure', min: 0, max: 1, default: 0.55 }
        ],
        switches: [{ id: 'mode', label: 'Excite', param: 'mode', positions: ['Pluck', 'Bow'], default: 0 }],
        inputs: [
            { id: 'trigger', label: 'Trig', port: 'trigger', signal: 'trigger', voltage: { min: 0, max: 10, normal: 0 } },
            { id: 'vOct', label: 'V/O', port: 'vOct', signal: 'cv', voltage: { min: -8, max: 8, normal: 0 } },
            { id: 'decayCV', label: 'Dcy', port: 'decayCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'dampCV', label: 'Dmp', port: 'dampCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'positionCV', label: 'Pos', port: 'positionCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'pressureCV', label: 'Press', port: 'pressureCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } }
        ],
        outputs: [
            { id: 'out', label: 'Out', port: 'out', signal: 'audio' }
        ]
    }
};
