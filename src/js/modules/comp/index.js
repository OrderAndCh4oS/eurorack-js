/**
 * COMP - Stereo-linked compressor/limiter
 *
 * Clean feed-forward compressor inspired by Eurorack bus compressors such as
 * Cosmotronic Messor and WMD MSCL. Thresholds are dB relative to 5 V peak.
 */

import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';
import { createSlew, createControlSmoother } from '../../utils/slew.js';
import { softLimitBusAudio } from '../../utils/voltage.js';
import { clamp, expMap } from '../../utils/math.js';

const FULL_SCALE_V = 5;
const MIN_LEVEL = 1e-8;
const SOFT_KNEE_DB = 6;
const MAX_GR_DB = 30;

function normFromExp(value, min, max) {
    return Math.log(value / min) / Math.log(max / min);
}

function dbToGain(db) {
    return Math.pow(10, db / 20);
}

function safeSample(value) {
    return Number.isFinite(value) ? value : 0;
}

function createBusColor(sampleRate) {
    const resampler = createOversampler2x();
    const cutoff = Math.min(3000, sampleRate / 16);
    const coefficient = 1 - Math.exp(-2 * Math.PI * cutoff / (2 * sampleRate));
    const clean = new Float64Array(OVERSAMPLE_LATENCY);
    const gains = new Float64Array(OVERSAMPLE_LATENCY);
    let firstPole = 0, secondPole = 0, cursor = 0;
    function residual(input, vcaBlend) {
        firstPole += coefficient * (input - firstPole);
        secondPole += coefficient * (firstPole - secondPole);
        const normalized = clamp(secondPole / FULL_SCALE_V, -1, 1);
        const valve = FULL_SCALE_V * normalized * (0.0096 - 0.06 * normalized * normalized);
        if (vcaBlend === 0) return valve;
        // The VCA color rounds broadband peaks. Both residuals have odd
        // symmetry and feed the same phase-aligned downsampler.
        const x = clamp(input / FULL_SCALE_V, -1.25, 1.25);
        const vca = FULL_SCALE_V * x * (0.018 - 0.12 * x * x);
        return valve + vcaBlend * (vca - valve);
    }
    return {
        process(input, linearMix, gainWet, vcaBlend = 0) {
            const even = resampler.up(input);
            const evenResidual = residual(even, vcaBlend);
            const oddResidual = residual(resampler.odd, vcaBlend);
            // Preserve the mix and gain from the same input frame as the
            // oversampled low/mid transformer contribution.
            const sample = clean[cursor] + gains[cursor] * resampler.down(evenResidual, oddResidual);
            clean[cursor] = linearMix;
            gains[cursor] = gainWet;
            cursor = (cursor + 1) % OVERSAMPLE_LATENCY;
            return sample;
        },
        reset() {
            firstPole = secondPole = cursor = 0;
            resampler.reset();
            clean.fill(0);
            gains.fill(0);
        }
    };
}

function thresholdToDb(norm) {
    return -36 + clamp(norm) * 36;
}

function makeupToDb(norm) {
    return -12 + clamp(norm) * 30;
}

function gainReductionFor(levelDb, thresholdDb, ratio, kneeDb) {
    const overDb = levelDb - thresholdDb;
    const ratioFactor = 1 - 1 / Math.max(1, ratio);

    if (ratioFactor <= 0) return 0;
    if (kneeDb <= 0) return overDb > 0 ? overDb * ratioFactor : 0;
    if (overDb <= -kneeDb / 2) return 0;
    if (overDb >= kneeDb / 2) return overDb * ratioFactor;

    const kneePosition = overDb + kneeDb / 2;
    return (kneePosition * kneePosition / (2 * kneeDb)) * ratioFactor;
}

export default {
    id: 'comp',
    name: 'COMP',
    hp: 8,
    color: 'module-color-eleven',
    category: 'utility',
    css: `
        .module-type-comp .socket-grid { column-gap: 2px; }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const outL = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);
        const env = new Float32Array(bufferSize);
        const gr = new Float32Array(bufferSize);

        const ownInL = new Float32Array(bufferSize);
        const ownInR = new Float32Array(bufferSize);
        const ownSidechain = new Float32Array(bufferSize);
        const ownThresholdCV = new Float32Array(bufferSize);
        const ownAttackCV = new Float32Array(bufferSize);
        const ownReleaseCV = new Float32Array(bufferSize);
        const ownMakeupCV = new Float32Array(bufferSize);
        const ownFilterCV = new Float32Array(bufferSize);

        const leds = { level: 0, gainReduction: 0, limit: 0 };
        const ledDecay = Math.exp(-bufferSize / (sampleRate * 0.12));
        const rmsCoef = Math.exp(-1 / (sampleRate * 0.01));

        const valveL = createBusColor(sampleRate);
        const valveR = createBusColor(sampleRate);
        const modeStep = 1 / Math.max(1, sampleRate * 0.005);
        let valveActive = false, valveBlend = 0, prime = 0;
        const controls = createControlSmoother(sampleRate, ['threshold', 'ratio', 'attack', 'release', 'makeup', 'sideFilter', 'mix']);
        const dcPole = 1 - Math.exp(-2 * Math.PI * 10 / sampleRate);
        let biasL = 0, biasR = 0;
        const dcBlend = createSlew({sampleRate, timeMs: 8});
        const colorSlew = createSlew({ sampleRate, timeMs: 8 });
        const trimSlew = createSlew({ sampleRate, timeMs: 10 });
        let firstBlock = true;
        let reductionDb = 0;
        let rmsState = 0;
        let lpState = 0;
        let hpState = 0;
        let hpPrevInput = 0;
        let rightInputConnected = false;
        let sidechainConnected = false;

        function stepValveBlend(target) {
            if (prime > 0) prime--;
            else valveBlend += clamp(target - valveBlend, -modeStep, modeStep);
            if (target === 0 && valveBlend === 0) valveActive = false;
        }

        function releaseIdleBias() {
            // A dormant parallel color path must not replay its last DC estimate.
            biasL *= 1 - dcPole;
            biasR *= 1 - dcPole;
            if (Math.abs(biasL) < 1e-24) biasL = 0;
            if (Math.abs(biasR) < 1e-24) biasR = 0;
        }

        function timeCoeff(timeMs) {
            return Math.exp(-1 / Math.max(1, sampleRate * timeMs * 0.001));
        }

        const dsp = {
            params: {
                threshold: 24 / 36,                  // -12 dB
                ratio: normFromExp(4, 1, 20),        // about 4:1
                attack: normFromExp(10, 0.1, 100),   // about 10 ms
                release: normFromExp(250, 10, 4000), // about 250 ms
                makeup: 12 / 30,                     // 0 dB
                detectorTrim: 0,                     // detector gain in dB
                sideFilter: normFromExp(120, 20, 8000),
                mix: 1,
                mode: 0,
                color: 0,
                detector: 0,
                filterMode: 0,
                bypass: 0
            },

            inputs: {
                inL: ownInL,
                inR: ownInR,
                sidechain: ownSidechain,
                thresholdCV: ownThresholdCV,
                attackCV: ownAttackCV,
                releaseCV: ownReleaseCV,
                makeupCV: ownMakeupCV,
                filterCV: ownFilterCV
            },

            outputs: { outL, outR, env, gr },
            leds,

            process() {
                const inputL = this.inputs.inL;
                const inputR = this.inputs.inR;
                const sidechain = this.inputs.sidechain;
                const thresholdCV = this.inputs.thresholdCV;
                const attackCV = this.inputs.attackCV;
                const releaseCV = this.inputs.releaseCV;
                const makeupCV = this.inputs.makeupCV;
                const filterCV = this.inputs.filterCV;

                const mode = Math.round(clamp(this.params.mode, 0, 2));
                const isLimitMode = mode === 1;
                const variMu = mode === 2;
                const detectorGain = dbToGain(clamp(this.params.detectorTrim, -18, 18));

                const usePeakDetector = isLimitMode || this.params.detector >= 0.5;
                const filterMode = Math.round(clamp(this.params.filterMode, 0, 2));
                const isBypassed = this.params.bypass >= 0.5;
                controls.prepare(this.params);
                const panel = controls.values;
                const color = Math.round(clamp(this.params.color, 0, 3));
                const dbx = Number(color === 2);
                const targetBlend = Number((color >= 2 || (color === 0 && variMu)) && !isBypassed);
                if (firstBlock) {
                    trimSlew.reset(detectorGain);
                    colorSlew.reset(dbx);
                    dcBlend.reset(Number(color >= 2));
                    valveBlend = targetBlend;
                }
                if (targetBlend && !valveActive) {
                    valveL.reset();
                    valveR.reset();
                    // Prime the new delay before moving away from live audio.
                    prime = firstBlock ? 0 : OVERSAMPLE_LATENCY;
                    valveActive = true;
                }
                firstBlock = false;

                let peakOut = 0;
                let maxReductionDb = 0;
                let clipped = false;
                // These controls can move at audio rate. Cache only an identical
                // input, and start fresh each block since modes may have changed.
                let lastFilter = NaN, lastFilterCV = NaN, filterCoefficient = 0;
                let lastAttack = NaN, attackCoefficient = 0;
                let lastRelease = NaN, releaseCoefficient = 0;
                let lastRatio = NaN, ratio = 20;

                if (isBypassed) {
                    reductionDb = 0;
                    rmsState = 0;
                }

                for (let i = 0; i < bufferSize; i++) {
                    controls.advance();
                    const wet = clamp(panel.mix);
                    const servo = dcBlend.process(Number(color >= 2));
                    const biasAmount = servo * wet;
                    const dryL = safeSample(inputL[i]);
                    const dryR = rightInputConnected ? safeSample(inputR[i]) : dryL;

                    if (isBypassed) {
                        if (biasL || biasR) releaseIdleBias();
                        let bypassL = dryL;
                        let bypassR = dryR;
                        if (valveActive) {
                            const delayedL = valveL.process(dryL, dryL, 0);
                            const delayedR = valveR.process(dryR, dryR, 0);
                            stepValveBlend(0);
                            bypassL += valveBlend * (delayedL - bypassL);
                            bypassR += valveBlend * (delayedR - bypassR);
                        }
                        const clippedL = softLimitBusAudio(bypassL);
                        const clippedR = softLimitBusAudio(bypassR);
                        outL[i] = clippedL;
                        outR[i] = clippedR;
                        env[i] = 0;
                        gr[i] = 0;

                        if (clippedL !== bypassL || clippedR !== bypassR) clipped = true;
                        peakOut = Math.max(peakOut, Math.abs(clippedL), Math.abs(clippedR));
                        continue;
                    }

                    let detectorSample = sidechainConnected
                        ? safeSample(sidechain[i])
                        : (Math.abs(dryL) >= Math.abs(dryR) ? dryL : dryR);

                    detectorSample *= trimSlew.process(detectorGain);
                    const filterMod = safeSample(filterCV[i]);
                    if (filterMode && (panel.sideFilter !== lastFilter || filterMod !== lastFilterCV)) {
                        lastFilter = panel.sideFilter;
                        lastFilterCV = filterMod;
                        const cutoff = clamp(expMap(lastFilter, 20, 8000) * 2 ** filterMod, 20, 8000);
                        const omega = 2 * Math.PI * cutoff / sampleRate;
                        filterCoefficient = filterMode === 1 ? 1 / (1 + omega) : 1 - Math.exp(-omega);
                    }

                    if (filterMode === 1) {
                        const nextHp = filterCoefficient * (hpState + detectorSample - hpPrevInput);
                        hpPrevInput = detectorSample;
                        hpState = nextHp;
                        detectorSample = nextHp;
                    } else if (filterMode === 2) {
                        lpState += filterCoefficient * (detectorSample - lpState);
                        detectorSample = lpState;
                    }

                    const detectorMagnitude = Math.abs(detectorSample);
                    let detectorLevel = detectorMagnitude;
                    if (!usePeakDetector) {
                        rmsState = rmsCoef * rmsState + (1 - rmsCoef) * detectorMagnitude * detectorMagnitude;
                        detectorLevel = Math.sqrt(Math.max(0, rmsState));
                    }

                    const levelDb = 20 * Math.log10(Math.max(detectorLevel, MIN_LEVEL) / FULL_SCALE_V);
                    const thresholdDb = clamp(thresholdToDb(panel.threshold) + safeSample(thresholdCV[i]) * 6, -48, 6);
                    if (!isLimitMode && panel.ratio !== lastRatio) {
                        lastRatio = panel.ratio;
                        ratio = expMap(lastRatio, 1, 20);
                    }
                    const vcaBlend = colorSlew.process(dbx);
                    const kneeDb = isLimitMode ? 0 : SOFT_KNEE_DB + 4 * vcaBlend;
                    // Integrating a progressively steeper slope gives a smooth
                    // knee from unity at threshold to the selected maximum ratio.
                    const over = Math.max(0, levelDb - thresholdDb);
                    const targetReductionDb = variMu
                        ? (1 - 1 / ratio) * (over + 9 * Math.expm1(-over / 9))
                        : gainReductionFor(levelDb, thresholdDb, ratio, kneeDb);

                    const attackNorm = clamp(panel.attack + safeSample(attackCV[i]) / 10);
                    const releaseNorm = clamp(panel.release + safeSample(releaseCV[i]) / 10);
                    if (attackNorm !== lastAttack) {
                        lastAttack = attackNorm;
                        const ms = expMap(attackNorm, 0.1, 100);
                        attackCoefficient = timeCoeff(isLimitMode ? Math.min(ms, 1) : ms);
                    }
                    if (releaseNorm !== lastRelease) {
                        lastRelease = releaseNorm;
                        releaseCoefficient = timeCoeff(expMap(releaseNorm, 10, 4000));
                    }
                    const coeff = targetReductionDb > reductionDb ? attackCoefficient : releaseCoefficient;
                    reductionDb = coeff * reductionDb + (1 - coeff) * targetReductionDb;

                    const makeupDb = clamp(makeupToDb(panel.makeup) + safeSample(makeupCV[i]) * 6, -24, 24);
                    const gain = dbToGain(makeupDb - reductionDb);
                    const processedL = dryL * gain;
                    const processedR = dryR * gain;
                    let mixedL = dryL * (1 - wet) + processedL * wet;
                    let mixedR = dryR * (1 - wet) + processedR * wet;
                    if (valveActive) {
                        const coloredL = valveL.process(dryL, mixedL, gain * wet, vcaBlend);
                        const coloredR = valveR.process(dryR, mixedR, gain * wet, vcaBlend);
                        stepValveBlend(targetBlend);
                        if (valveBlend === 1) {
                            mixedL = coloredL;
                            mixedR = coloredR;
                        } else {
                            mixedL += valveBlend * (coloredL - mixedL);
                            mixedR += valveBlend * (coloredR - mixedR);
                        }
                    }
                    // Integrate the emitted sample so asymmetric rail excursions
                    // also settle. Follow preserves historical program transfer.
                    mixedL -= biasAmount * biasL;
                    mixedR -= biasAmount * biasR;
                    const clippedL = softLimitBusAudio(mixedL);
                    const clippedR = softLimitBusAudio(mixedR);

                    if (biasAmount > 1e-8) {
                        // The delivered dry component is the servo's reachable
                        // target even when a hot stereo bus exceeds the audio rail.
                        const wetBiasL = clippedL - softLimitBusAudio(dryL * (1 - wet));
                        const wetBiasR = clippedR - softLimitBusAudio(dryR * (1 - wet));
                        const normalize = 1 / Math.max(0.05, wet);
                        biasL += dcPole * (wetBiasL * normalize - (1 - servo) * biasL);
                        biasR += dcPole * (wetBiasR * normalize - (1 - servo) * biasR);
                        if (Math.abs(biasL) < 1e-24) biasL = 0;
                        if (Math.abs(biasR) < 1e-24) biasR = 0;
                    } else if (biasL || biasR) releaseIdleBias();
                    outL[i] = clippedL;
                    outR[i] = clippedR;
                    env[i] = clamp(detectorLevel / FULL_SCALE_V, 0, 1) * 10;
                    gr[i] = clamp(reductionDb / MAX_GR_DB, 0, 1) * 10;

                    if (clippedL !== mixedL || clippedR !== mixedR) clipped = true;
                    peakOut = Math.max(peakOut, Math.abs(clippedL), Math.abs(clippedR));
                    maxReductionDb = Math.max(maxReductionDb, reductionDb);
                }

                leds.level = Math.max(clamp(peakOut / FULL_SCALE_V), leds.level * ledDecay);
                leds.gainReduction = isBypassed ? 0 : Math.max(clamp(maxReductionDb / MAX_GR_DB), leds.gainReduction * ledDecay);
                leds.limit = isLimitMode ? 1 : Math.max(clipped ? 1 : 0, leds.limit * ledDecay);

            },

            onInputConnected(port) {
                if (port === 'inR') rightInputConnected = true;
                else if (port === 'sidechain') sidechainConnected = true;
            },

            onInputDisconnected(port) {
                if (port === 'inR') rightInputConnected = false;
                else if (port === 'sidechain') sidechainConnected = false;
            },

            reset() {
                valveL.reset();
                valveR.reset();
                controls.reset();
                biasL = biasR = 0;
                valveActive = false;
                valveBlend = prime = 0;
                firstBlock = true;
                reductionDb = 0;
                rmsState = 0;
                lpState = 0;
                hpState = 0;
                hpPrevInput = 0;

                ownInL.fill(0);
                ownInR.fill(0);
                ownSidechain.fill(0);
                ownThresholdCV.fill(0);
                ownAttackCV.fill(0);
                ownReleaseCV.fill(0);
                ownMakeupCV.fill(0);
                ownFilterCV.fill(0);

                outL.fill(0);
                outR.fill(0);
                env.fill(0);
                gr.fill(0);
                leds.level = 0;
                leds.gainReduction = 0;
                leds.limit = 0;
            }
        };

        return dsp;
    },

    ui: {
        leds: ['level', 'gainReduction', 'limit'],
        knobs: [
            { id: 'threshold', label: 'Thrs', small: true, param: 'threshold', min: 0, max: 1, default: 24 / 36 },
            { id: 'ratio', label: 'Ratio', small: true, param: 'ratio', min: 0, max: 1, default: normFromExp(4, 1, 20) },
            { id: 'attack', label: 'Atk', small: true, param: 'attack', min: 0, max: 1, default: normFromExp(10, 0.1, 100) },
            { id: 'release', label: 'Rel', small: true, param: 'release', min: 0, max: 1, default: normFromExp(250, 10, 4000) },
            { id: 'makeup', label: 'Make', small: true, param: 'makeup', min: 0, max: 1, default: 12 / 30 },
            { id: 'detectorTrim', label: 'Det dB', small: true, param: 'detectorTrim', min: -18, max: 18, default: 0 },
            { id: 'sideFilter', label: 'SCF', small: true, param: 'sideFilter', min: 0, max: 1, default: normFromExp(120, 20, 8000) },
            { id: 'mix', label: 'Mix', small: true, param: 'mix', min: 0, max: 1, default: 1 }
        ],
        switches: [
            { id: 'color', label: 'Color', param: 'color', positions: ['Follow', 'Clean', 'DBX', 'Vari-Mu'], default: 0 },
            { id: 'mode', label: 'Mode', param: 'mode', positions: ['Comp', 'Limit', 'Vari-Mu'], default: 0 },
            { id: 'detector', label: 'Det', param: 'detector', positions: ['RMS', 'Peak'], default: 0 },
            { id: 'filterMode', label: 'Filt', param: 'filterMode', positions: ['Off', 'HP', 'LP'], default: 0 },
            { id: 'bypass', label: 'Byp', param: 'bypass', positions: ['On', 'Byp'], default: 0 }
        ],
        inputs: [
            { id: 'inL', label: 'L', port: 'inL', signal: 'audio', voltage: { min: -10, max: 10, normal: 0 } },
            { id: 'inR', label: 'R', port: 'inR', signal: 'audio', voltage: { min: -10, max: 10, normal: 0 } },
            { id: 'sidechain', label: 'SC', port: 'sidechain', signal: 'audio', voltage: { min: -10, max: 10, normal: 0 } },
            { id: 'thresholdCV', label: 'Thr', port: 'thresholdCV', signal: 'cv' },
            { id: 'attackCV', label: 'Atk', port: 'attackCV', signal: 'cv' },
            { id: 'releaseCV', label: 'Rel', port: 'releaseCV', signal: 'cv' },
            { id: 'makeupCV', label: 'Mak', port: 'makeupCV', signal: 'cv' },
            { id: 'filterCV', label: 'Flt', port: 'filterCV', signal: 'cv' }
        ],
        socketLayout: {
            columns: [
                { label: 'In', columns: 2, ports: ['inL', 'inR', 'sidechain', 'filterCV', 'thresholdCV', 'makeupCV', 'attackCV', 'releaseCV'] },
                { label: 'Out', columns: 2, ports: ['outL', 'outR', 'env', 'gr'] }
            ]
        },
        outputs: [
            { id: 'outL', label: 'L', port: 'outL', signal: 'audio' },
            { id: 'outR', label: 'R', port: 'outR', signal: 'audio' },
            { id: 'env', label: 'Env', port: 'env', signal: 'cv', voltage: { min: 0, max: 10 } },
            { id: 'gr', label: 'GR', port: 'gr', signal: 'cv', voltage: { min: 0, max: 10 } }
        ]
    }
};
