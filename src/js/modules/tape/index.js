/**
 * TAPE - Tape-style delay
 *
 * Inspired-by stereo tape echo with record saturation, multi-head reads,
 * wow/flutter, crinkle/dropouts, tap timing, clock output, and freeze.
 */

import { createNativeStudioRecorders } from './native-studio.js';
import { createControlSmoother } from '../../utils/slew.js';
import { createOversampler2x } from '../../utils/oversampling.js';
import { clamp, expMap } from '../../utils/math.js';
import { createLinearCircularReader } from '../../utils/interpolation.js';

const MIN_DELAY_MS = 50;
const MAX_DELAY_MS = 2500;
const MAX_BUFFER_SECONDS = 4;
const TAP_THRESHOLD = 2.5;
const FREEZE_THRESHOLD = 1;
const OUTPUT_LIMIT = 5;
const CLOCK_HIGH = 10;
const TWO_PI = Math.PI * 2;
const PRNG_SEED = 0x51f15eED;

const HEAD_CONFIGS = [
    {
        ratios: [1],
        gains: [1]
    },
    {
        ratios: [0.25, 0.5, 0.75, 1],
        gains: [0.35, 0.45, 0.65, 1]
    },
    {
        ratios: [1 / 6, 1 / 3, 2 / 3, 1],
        gains: [0.35, 0.5, 0.75, 1]
    }
].map(config => {
    const sum = config.gains.reduce((total, value) => total + value, 0);
    return {
        ratios: config.ratios,
        gains: config.gains.map(value => value / sum)
    };
});

function finite(value, fallback = 0) {
    return Number.isFinite(value) ? value : fallback;
}

function clampFinite(value, lo = 0, hi = 1, fallback = 0) {
    return clamp(finite(value, fallback), lo, hi);
}

function onePoleCoeff(cutoffHz, sampleRate) {
    const cutoff = clamp(finite(cutoffHz), 1, sampleRate * 0.45);
    return clamp(1 - Math.exp(-TWO_PI * cutoff / sampleRate), 0, 1);
}

function highpassAlpha(cutoffHz, sampleRate) {
    const cutoff = clamp(finite(cutoffHz), 1, sampleRate * 0.45);
    return clamp(Math.exp(-TWO_PI * cutoff / sampleRate), 0, 1);
}

function outputLimit(value) {
    if (!Number.isFinite(value)) return 0;
    return clamp(value, -OUTPUT_LIMIT, OUTPUT_LIMIT);
}

function softSaturateVolts(value, driveAmount) {
    const input = finite(value);
    const drive = clampFinite(driveAmount);
    const gain = 1 + drive * 8;
    const driven = Math.tanh((input / OUTPUT_LIMIT) * gain) / Math.tanh(gain) * OUTPUT_LIMIT;

    return input * (1 - drive * 0.35) + driven * drive * 0.35;
}

const feedbackNormalization = Math.tanh(1.5);
function feedbackSaturate(value) {
    return Math.tanh(finite(value) / OUTPUT_LIMIT * 1.5) / feedbackNormalization * OUTPUT_LIMIT;
}

export function createStudioRecorder() {
    const record = createOversampler2x(), loop = createOversampler2x();
    const recordInner = createOversampler2x(), loopInner = createOversampler2x();

    // Studio caps record gain at 7× to keep hot treble clean after decimation.
    let lastDrive = NaN, gain = 1, gainNormalization = 1, cleanMix = 1;
    function saturateRecord(input, drive) {
        const driven = Math.tanh((input / OUTPUT_LIMIT) * gain) / gainNormalization * OUTPUT_LIMIT;
        return input * cleanMix + driven * drive * 0.35;
    }
    function recordPair(input, tail, drive, feedback, noise) {
        const inputEven = recordInner.up(input);
        const loopEven = loopInner.up(tail);
        const even = outputLimit(saturateRecord(inputEven, drive) + feedbackSaturate(loopEven) * feedback + noise);
        const odd = outputLimit(saturateRecord(recordInner.odd, drive) + feedbackSaturate(loopInner.odd) * feedback + noise);
        return recordInner.down(even, odd);
    }

    return {
        process(input, tail, drive, feedback, noise) {
            if (drive !== lastDrive) {
                lastDrive = drive;
                gain = 1 + drive * 6;
                gainNormalization = Math.tanh(gain);
                cleanMix = 1 - drive * 0.35;
            }
            const inputEven = record.up(input);
            const loopEven = loop.up(tail);
            const even = recordPair(inputEven, loopEven, drive, feedback, noise);
            const odd = recordPair(record.odd, loop.odd, drive, feedback, noise);
            return record.down(even, odd);
        },
        reset() {
            record.reset();
            loop.reset();
            recordInner.reset();
            loopInner.reset();
        }
    };
}

function delayMsFromNorm(norm) {
    return expMap(clampFinite(norm), MIN_DELAY_MS, MAX_DELAY_MS);
}

function headModeFromParam(value) {
    return Math.round(clampFinite(value, 0, 2, 1));
}

export default {
    id: 'tape',
    insertionDefaults: { recordMode: 1 },
    name: 'TAPE',
    hp: 8,
    color: 'module-color-three',
    category: 'effect',
    css: `
        .module-type-tape .button-bank { gap: 4px; }
        .module-type-tape .knob.knob-sm { width: var(--knob-sm); height: var(--knob-sm); }
        .module-type-tape .jack { width: var(--jack-size); height: var(--jack-size); }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const clock = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);

        const ownAudio = new Float32Array(bufferSize);
        const ownTimeCV = new Float32Array(bufferSize);
        const ownSpeedCV = new Float32Array(bufferSize);
        const ownFeedbackCV = new Float32Array(bufferSize);
        const ownMixCV = new Float32Array(bufferSize);
        const ownTap = new Float32Array(bufferSize);
        const ownFreezeGate = new Float32Array(bufferSize);

        const inputs = {
            audio: ownAudio,
            timeCV: ownTimeCV,
            speedCV: ownSpeedCV,
            feedbackCV: ownFeedbackCV,
            mixCV: ownMixCV,
            tap: ownTap,
            freezeGate: ownFreezeGate,
            inR: new Float32Array(bufferSize)
        };

        const leds = {
            level: 0,
            freeze: 0,
            clock: 0,
            dropout: 0
        };

        const delayBufferSize = Math.ceil(sampleRate * MAX_BUFFER_SECONDS) + 4;
        const maxDelaySamples = delayBufferSize - 4;
        const minNominalDelaySamples = MIN_DELAY_MS * sampleRate / 1000;
        const maxNominalDelaySamples = MAX_DELAY_MS * sampleRate / 1000;
        const tapDebounceSamples = Math.max(1, Math.floor(sampleRate * 0.01));
        const clockPulseSamples = Math.max(1, Math.floor(sampleRate * 0.005));
        const delaySlewCoeff = 1 - Math.exp(-1 / Math.max(1, sampleRate * 0.02));
        const headModeFadeStep = 1 / Math.max(1, sampleRate * 0.01);

        // Each gesture loops at most the preceding two seconds of the wet bus.
        // Echo recording, Tap and Clock keep running beneath transport playback.
        const captureSize = Math.max(2, Math.round(sampleRate * 2));
        const nativeRecorders = createNativeStudioRecorders();
        function makeChannel(index) {
            const delay = new Float32Array(delayBufferSize);
            const capture = new Float32Array(captureSize);
            return {
                studio: nativeRecorders?.[index] ?? createStudioRecorder(),
                delay, headSignal: 0,
                capture, readCapture: createLinearCircularReader(capture),
                hpInput: 0, hpOutput: 0, lowpass: 0, crinkleLow: 0, clipBias: 0
            };
        }
        const left = makeChannel(0), right = makeChannel(1);
        const textureCoeff = onePoleCoeff(900, sampleRate);
        const biasCoeff = onePoleCoeff(8, sampleRate);
        const transportFadeStep = 1 / Math.max(1, sampleRate * 0.02);
        const speedStep = 1 / Math.max(1, sampleRate * 0.25);
        let writeIndex = 0, captureWrite = 0, captured = 0, captureStart = 0;
        let readPosition = 0, playbackSpeed = 1, transportMix = 0;
        let playingCapture = false, rightConnected = false;
        let dropout = 0;
        let studioBlend = 0;
        let studioActive = false, usedStudio = false;
        const recordFadeStep = 1 / Math.max(1, sampleRate * 0.01);
        let wowPhase = 0;
        let flutterPhase = 0;
        let crinkleNoise = 0;
        let dropoutSamples = 0;
        let dropoutTotalSamples = 1;
        let dropoutDepth = 0;
        let dropoutCountdown = Math.max(1, Math.floor(sampleRate * 0.05));
        let randomState = PRNG_SEED;
        const panel = createControlSmoother(sampleRate,
            ['drive', 'wow', 'crinkle', 'hpAlpha', 'lpCoeff', 'recordHiss', 'playbackHiss', 'feedback', 'mix']);
        const targets = {};
        let sampleCounter = 0;
        let lastTapHigh = false;
        let lastTapEdgeSample = -Infinity;
        let lastTapSample = null;
        let tappedDelayMs = null;
        let clockPhaseSamples = 0;
        let clockPulseRemaining = 0;
        let smoothedDelayMs = null;
        let currentHeadMode = 1;
        let previousHeadMode = 1;
        let headModeFade = 1;
        let headModeInitialized = false;

        function random() {
            randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
            return randomState / 0x100000000;
        }

        function clearInputBuffers() {
            ownAudio.fill(0);
            inputs.inR.fill(0);
            ownTimeCV.fill(0);
            ownSpeedCV.fill(0);
            ownFeedbackCV.fill(0);
            ownMixCV.fill(0);
            ownTap.fill(0);
            ownFreezeGate.fill(0);
        }

        function clearState() {
            writeIndex = 0;
            for (const channel of [left, right]) {
                channel.studio.reset();
                channel.delay.fill(0);
                channel.capture.fill(0);
                channel.hpInput = channel.hpOutput = channel.lowpass = channel.crinkleLow = channel.clipBias = 0;
            }
            captureWrite = captured = captureStart = readPosition = transportMix = dropout = 0;
            playbackSpeed = 1;
            playingCapture = false;
            studioBlend = 0;
            studioActive = usedStudio = false;
            wowPhase = 0;
            flutterPhase = 0;
            crinkleNoise = 0;
            dropoutSamples = 0;
            dropoutTotalSamples = 1;
            dropoutDepth = 0;
            dropoutCountdown = Math.max(1, Math.floor(sampleRate * 0.05));
            randomState = PRNG_SEED;
            panel.reset();
            sampleCounter = 0;
            lastTapHigh = false;
            lastTapEdgeSample = -Infinity;
            lastTapSample = null;
            tappedDelayMs = null;
            clockPhaseSamples = 0;
            clockPulseRemaining = 0;
            smoothedDelayMs = null;
            currentHeadMode = 1;
            previousHeadMode = 1;
            headModeFade = 1;
            headModeInitialized = false;
        }

        const crinkleDecay = Math.pow(0.995, 44100 / sampleRate);

        function updateCrinkle(crinkle) {
            const amount = clampFinite(crinkle);

            if (amount <= 0) {
                crinkleNoise *= crinkleDecay;
                if (Math.abs(crinkleNoise) < 1e-24) crinkleNoise = 0;
                dropout = 0;
                return;
            }

            const jitterTarget = random() * 2 - 1;
            const jitterCoeff = 0.002 + amount * 0.018;
            crinkleNoise += jitterCoeff * (jitterTarget - crinkleNoise);

            if (dropoutSamples > 0) {
                dropoutSamples--;
            } else {
                dropoutDepth = 0;
                dropoutTotalSamples = 1;
                dropoutCountdown--;

                if (dropoutCountdown <= 0) {
                    if (amount > 0.1) {
                        dropoutTotalSamples = Math.max(1, Math.floor((0.01 + random() * 0.07) * sampleRate));
                        dropoutSamples = dropoutTotalSamples;
                        dropoutDepth = clamp((0.12 + random() * 0.72) * amount, 0, 0.95);
                        dropoutCountdown = Math.max(
                            1,
                            Math.floor((0.03 + (1 - amount) * 0.55 + random() * 0.08) * sampleRate)
                        );
                    } else {
                        dropoutCountdown = Math.max(1, Math.floor((0.45 + random() * 0.5) * sampleRate));
                    }
                }
            }

            if (dropoutSamples <= 0) {
                dropout = 0;
                return;
            }

            const progress = 1 - dropoutSamples / dropoutTotalSamples;
            const edge = Math.sin(Math.PI * clamp(progress, 0, 1));
            dropout = dropoutDepth * edge;
        }

        function maybeUpdateTap(tapValue) {
            const high = finite(tapValue) > TAP_THRESHOLD;
            const now = sampleCounter;

            if (high && !lastTapHigh && now - lastTapEdgeSample >= tapDebounceSamples) {
                if (lastTapSample !== null) {
                    const intervalSamples = now - lastTapSample;
                    const intervalMs = intervalSamples * 1000 / sampleRate;
                    tappedDelayMs = clamp(intervalMs, MIN_DELAY_MS, MAX_DELAY_MS);
                    // Preserve exact tap timing and transient playback. Knob/CV
                    // changes use the read-head slew below.
                    smoothedDelayMs = tappedDelayMs;
                }

                lastTapSample = now;
                lastTapEdgeSample = now;
            }

            lastTapHigh = high;
        }

        let lastTime = NaN, knobDelayMs = 0;
        function baseDelayMs(time, timeCV) {
            if (tappedDelayMs !== null) return tappedDelayMs;
            const norm = clampFinite(time + finite(timeCV) / 10);
            if (lastTime !== norm) {
                knobDelayMs = delayMsFromNorm(norm);
                lastTime = norm;
            }
            return knobDelayMs;
        }

        function slewDelayMs(target) {
            if (smoothedDelayMs === null) {
                smoothedDelayMs = target;
            } else {
                smoothedDelayMs += delaySlewCoeff * (target - smoothedDelayMs);
            }
            return smoothedDelayMs;
        }

        function readHeads(config, head4Delay, wowOffset) {
            let wetL = 0, wetR = 0;
            for (let head = 0; head < config.ratios.length; head++) {
                const headDelay = clamp(head4Delay * config.ratios[head] + wowOffset, 1, maxDelaySamples);
                const position = writeIndex - headDelay;
                const floor = Math.floor(position);
                const fraction = position - floor;
                // A clamped head is at most one complete turn behind the writer.
                const a = floor < 0 ? floor + delayBufferSize : floor;
                const b = a + 1 === delayBufferSize ? 0 : a + 1;
                const gain = config.gains[head];
                wetL += (left.delay[a] * (1 - fraction) + left.delay[b] * fraction) * gain;
                wetR += (right.delay[a] * (1 - fraction) + right.delay[b] * fraction) * gain;
            }
            left.headSignal = wetL;
            right.headSignal = wetR;
        }

        function readCapture(channel, overlap) {
            if (captured < 2) return 0;
            let sample = channel.readCapture(captureStart + readPosition);
            const seam = readPosition - (captured - overlap);
            if (seam > 0) {
                const next = channel.readCapture(captureStart + seam);
                sample += (next - sample) * (seam / overlap);
            }
            return sample * Math.min(1, playbackSpeed / 0.08);
        }

        function processChannel(channel, input, feedback, mix, frozen,
            hpAlpha, lpCoeff, drive, recordNoise, playbackNoise, overlap) {
            let wet = channel.headSignal;
            // A crinkled patch loses oxide contact primarily at short wavelengths.
            channel.crinkleLow += textureCoeff * (wet - channel.crinkleLow);
            wet -= dropout * (0.90 * (wet - channel.crinkleLow) + 0.07 * channel.crinkleLow);
            channel.hpOutput = hpAlpha * (channel.hpOutput + wet - channel.hpInput);
            channel.hpInput = wet;
            channel.lowpass += lpCoeff * (channel.hpOutput - channel.lowpass);
            if (usedStudio) {
                // A single silent Studio repeat can leave the feedback poles in
                // float32 subnormal range for thousands of host samples.
                if (Math.abs(channel.crinkleLow) < 1e-24) channel.crinkleLow = 0;
                if (Math.abs(channel.hpOutput) < 1e-24) channel.hpOutput = 0;
                if (Math.abs(channel.lowpass) < 1e-24) channel.lowpass = 0;
            }
            let recorded = 0;
            if (studioBlend < 1 && !frozen) {
                recorded = outputLimit(softSaturateVolts(input, drive) + feedbackSaturate(channel.lowpass) * feedback + recordNoise);
            }
            if (studioActive) {
                const filtered = channel.studio.process(input, channel.lowpass, drive, feedback, recordNoise);
                recorded += studioBlend * (filtered - recorded);
            }
            if (usedStudio && Math.abs(recorded) < 1e-24) recorded = 0;
            if (!frozen) channel.delay[writeIndex] = recorded;

            // Only the top feedback range needs extra delivery headroom. Track
            // the clipping error itself so ordinary repeats keep their original EQ.
            const headroom = 1 - Math.max(0, feedback - 0.68);
            const colored = channel.lowpass * headroom + playbackNoise;
            const limited = outputLimit(colored);
            channel.clipBias += biasCoeff * (limited - colored - channel.clipBias);
            if (usedStudio && Math.abs(channel.clipBias) < 1e-24) channel.clipBias = 0;
            let audible = limited - channel.clipBias;
            if (playingCapture) {
                audible += transportMix * (readCapture(channel, overlap) - audible);
            } else {
                channel.capture[captureWrite] = audible;
            }
            return outputLimit(input * (1 - mix) + audible * mix);
        }

        function nextClockSample(periodSamples) {
            clockPhaseSamples += 1;
            if (clockPhaseSamples >= periodSamples) {
                clockPhaseSamples -= periodSamples;
                clockPulseRemaining = clockPulseSamples;
            }

            const value = clockPulseRemaining > 0 ? CLOCK_HIGH : 0;
            if (clockPulseRemaining > 0) clockPulseRemaining--;
            return value;
        }

        return {
            params: {
                time: 0.45,
                feedback: 0.35,
                mix: 0.45,
                drive: 0.25,
                age: 0.35,
                lowCut: 0.2,
                wow: 0.15,
                crinkle: 0.05,
                freeze: 0,
                headMode: 1,
                transport: 0,
                recordMode: 0,
                hiss: 0
            },

            inputs,
            outputs: { out, clock, outR },
            leds,

            process() {
                const audio = this.inputs.audio;
                const timeCV = this.inputs.timeCV;
                const speedCV = this.inputs.speedCV;
                const feedbackCV = this.inputs.feedbackCV;
                const mixCV = this.inputs.mixCV;
                const tap = this.inputs.tap;
                const freezeGate = this.inputs.freezeGate;

                targets.drive = clampFinite(this.params.drive);
                const age = clampFinite(this.params.age);
                const lowCut = clampFinite(this.params.lowCut);
                targets.wow = clampFinite(this.params.wow);
                targets.crinkle = clampFinite(this.params.crinkle);
                targets.hpAlpha = highpassAlpha(20 * Math.pow(50, lowCut), sampleRate);
                targets.lpCoeff = onePoleCoeff(18000 * Math.pow(1200 / 18000, age), sampleRate);
                targets.recordHiss = Math.max(0, age - 0.5) * Math.max(0, targets.crinkle - 0.2) * 0.015;
                // Uniform noise RMS = peak / sqrt(3), referenced to a 5 V rail.
                targets.playbackHiss = clampFinite(this.params.hiss) * 5 * Math.sqrt(3) * 10 ** (-55 / 20);
                targets.feedback = clampFinite(this.params.feedback);
                targets.mix = clampFinite(this.params.mix);
                panel.prepare(targets);
                const studioTarget = Number(this.params.recordMode >= 0.5);
                const settings = studioTarget || studioActive ? panel.values : targets;
                if (sampleCounter === 0) studioBlend = studioTarget;
                if (studioTarget && !studioActive) {
                    left.studio.reset();
                    right.studio.reset();
                    studioActive = usedStudio = true;
                }
                const transport = Math.round(clampFinite(this.params.transport, 0, 2));
                if (transport !== 0 && !playingCapture) {
                    captureStart = (captureWrite - captured + captureSize) % captureSize;
                    readPosition = Math.max(0, captured - sampleRate * 0.25);
                    playingCapture = true;
                }
                const overlap = Math.min(captured * 0.25, sampleRate * 0.02);
                const targetSpeed = transport === 2 ? 0 : 0.5;
                const requestedHeadMode = headModeFromParam(this.params.headMode);
                if (!headModeInitialized) {
                    currentHeadMode = requestedHeadMode;
                    previousHeadMode = requestedHeadMode;
                    headModeFade = 1;
                    headModeInitialized = true;
                } else if (requestedHeadMode !== currentHeadMode) {
                    previousHeadMode = currentHeadMode;
                    currentHeadMode = requestedHeadMode;
                    headModeFade = 0;
                }

                let peak = 0;
                let lastDropout = 0;
                let lastFreeze = 0;
                let lastClock = 0;

                for (let i = 0; i < bufferSize; i++) {
                    panel.advance();
                    const {drive, wow, crinkle, hpAlpha, lpCoeff, recordHiss, playbackHiss} = settings;
                    maybeUpdateTap(tap[i]);

                    const delayMs = slewDelayMs(baseDelayMs(this.params.time, timeCV[i]));
                    const speedRatio = Math.pow(2, clamp(finite(speedCV[i]), -3, 3));
                    const head4Delay = clamp(delayMs * sampleRate / 1000 / speedRatio, 1, maxDelaySamples);
                    const feedback = clamp(settings.feedback + finite(feedbackCV[i]) / 10, 0, 0.98);
                    const mix = clamp(settings.mix + finite(mixCV[i]) / 10, 0, 1);
                    const freezeActive = this.params.freeze === 1 || finite(freezeGate[i]) >= FREEZE_THRESHOLD;
                    updateCrinkle(crinkle);

                    const wowDepth = Math.min(head4Delay * 0.025, sampleRate * 0.025) * wow +
                        crinkle * sampleRate * 0.0015;
                    const wowOffset = wowDepth * (
                        Math.sin(wowPhase) * 0.65 +
                        Math.sin(flutterPhase) * 0.25 +
                        crinkleNoise * 0.10
                    );

                    if (playingCapture) {
                        playbackSpeed += clamp(targetSpeed - playbackSpeed, -speedStep, speedStep);
                        transportMix = clamp(transportMix + (transport ? transportFadeStep : -transportFadeStep), 0, 1);
                    }
                    studioBlend += clamp(studioTarget - studioBlend, -recordFadeStep, recordFadeStep);
                    if (studioBlend === 0 && !studioTarget) studioActive = false;
                    const input = finite(audio[i]);
                    const inputR = rightConnected ? finite(inputs.inR[i]) : input;
                    const noiseL = recordHiss ? (2 * random() - 1) * recordHiss : 0;
                    const noiseR = rightConnected && recordHiss ? (2 * random() - 1) * recordHiss : noiseL;
                    const floorL = playbackHiss ? (2 * random() - 1) * playbackHiss : 0;
                    const floorR = rightConnected && playbackHiss ? (2 * random() - 1) * playbackHiss : floorL;
                    readHeads(HEAD_CONFIGS[currentHeadMode], head4Delay, wowOffset);
                    if (headModeFade < 1) {
                        const nextL = left.headSignal, nextR = right.headSignal;
                        readHeads(HEAD_CONFIGS[previousHeadMode], head4Delay, wowOffset);
                        left.headSignal += (nextL - left.headSignal) * headModeFade;
                        right.headSignal += (nextR - right.headSignal) * headModeFade;
                    }
                    out[i] = processChannel(left, input, feedback, mix, freezeActive,
                        hpAlpha, lpCoeff, drive, noiseL, floorL, overlap);
                    outR[i] = processChannel(right, inputR, feedback, mix, freezeActive,
                        hpAlpha, lpCoeff, drive, noiseR, floorR, overlap);
                    headModeFade = Math.min(1, headModeFade + headModeFadeStep);
                    if (playingCapture) {
                        if (captured >= 2) {
                            readPosition += playbackSpeed;
                            if (readPosition >= captured) readPosition -= captured - overlap;
                        }
                        if (transportMix === 0 && transport === 0) {
                            playingCapture = false;
                            playbackSpeed = 1;
                            // The live echo ran during the gesture. Only contiguous
                            // new wet audio may enter the next capture.
                            captured = 0;
                        }
                    } else {
                        captureWrite = (captureWrite + 1) % captureSize;
                        captured = Math.min(captureSize, captured + 1);
                    }

                    const clockValue = nextClockSample(head4Delay);
                    clock[i] = clockValue;

                    writeIndex = (writeIndex + 1) % delayBufferSize;
                    wowPhase += TWO_PI * (0.18 + wow * 0.32) / sampleRate;
                    flutterPhase += TWO_PI * (5.2 + wow * 2.1) / sampleRate;
                    if (wowPhase >= TWO_PI) wowPhase -= TWO_PI;
                    if (flutterPhase >= TWO_PI) flutterPhase -= TWO_PI;
                    sampleCounter++;

                    peak = Math.max(peak, Math.abs(out[i]), Math.abs(outR[i]));
                    lastDropout = dropout;
                    lastFreeze = freezeActive ? 1 : 0;
                    lastClock = clockValue > 0 ? 1 : 0;
                }

                leds.level = clamp(peak / OUTPUT_LIMIT, 0, 1);
                leds.freeze = lastFreeze;
                leds.clock = lastClock;
                leds.dropout = clamp(lastDropout, 0, 1);

            },

            onInputConnected(port) {
                if (port === 'inR') rightConnected = true;
            },
            onInputDisconnected(port) {
                if (port === 'inR') rightConnected = false;
            },
            reset() {
                outR.fill(0);
                out.fill(0);
                clock.fill(0);
                clearInputBuffers();
                clearState();
                leds.level = 0;
                leds.freeze = 0;
                leds.clock = 0;
                leds.dropout = 0;
            },

            get delayRange() {
                return {
                    minSamples: minNominalDelaySamples,
                    maxSamples: Math.min(maxNominalDelaySamples, maxDelaySamples)
                };
            }
        };
    },

    ui: {
        leds: ['level', 'freeze', 'clock', 'dropout'],
        knobs: [
            { id: 'time', label: 'Time', small: true, param: 'time', min: 0, max: 1, default: 0.45 },
            { id: 'feedback', label: 'Fdbk', small: true, param: 'feedback', min: 0, max: 1, default: 0.35 },
            { id: 'mix', label: 'Mix', small: true, param: 'mix', min: 0, max: 1, default: 0.45 },
            { id: 'drive', label: 'Drive', small: true, param: 'drive', min: 0, max: 1, default: 0.25 },
            { id: 'age', label: 'Age', small: true, param: 'age', min: 0, max: 1, default: 0.35 },
            { id: 'lowCut', label: 'Low Cut', small: true, param: 'lowCut', min: 0, max: 1, default: 0.2 },
            { id: 'wow', label: 'Wow', small: true, param: 'wow', min: 0, max: 1, default: 0.15 },
            { id: 'crinkle', label: 'Crnk', small: true, param: 'crinkle', min: 0, max: 1, default: 0.05 },
            { id: 'hiss', label: 'Hiss', small: true, param: 'hiss', min: 0, max: 1, default: 0 }
        ],
        switches: [
            { id: 'freeze', label: 'Freeze', param: 'freeze', default: 0 },
            { id: 'recordMode', label: 'Record', param: 'recordMode', positions: ['Classic', 'Studio'], default: 0 },
            { id: 'transport', label: 'Transport', param: 'transport', positions: ['Live', 'Half', 'Stop'], default: 0 }
        ],
        buttons: [
            { id: 'headMode', label: 'Heads', param: 'headMode', values: [0, 1, 2], default: 1 }
        ],
        inputs: [
            { id: 'audio', label: 'In', port: 'audio', signal: 'audio' },
            { id: 'timeCV', label: 'Time', port: 'timeCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'speedCV', label: 'Speed', port: 'speedCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'feedbackCV', label: 'Fdbk', port: 'feedbackCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'mixCV', label: 'Mix', port: 'mixCV', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'tap', label: 'Tap', port: 'tap', signal: 'trigger' },
            { id: 'freezeGate', label: 'Freeze', port: 'freezeGate', signal: 'gate' },
            { id: 'inR', label: 'In R', port: 'inR', signal: 'audio' }
        ],
        outputs: [
            { id: 'out', label: 'Out', port: 'out', signal: 'audio' },
            { id: 'clock', label: 'Clock', port: 'clock', signal: 'gate' },
            { id: 'outR', label: 'Out R', port: 'outR', signal: 'audio' }
        ],
        socketLayout: {
            columns: [
                {
                    className: 'socket-column-left',
                    columns: 1,
                    ports: ['audio', 'inR', 'tap', 'freezeGate']
                },
                {
                    className: 'socket-column-right',
                    columns: 2,
                    ports: ['out', 'outR', 'clock', 'timeCV', 'speedCV', 'feedbackCV', 'mixCV']
                }
            ]
        }
    }
};
