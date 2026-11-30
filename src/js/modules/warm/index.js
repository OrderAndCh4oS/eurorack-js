import { clamp } from '../../utils/math.js';
import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';
import { createNativeDspKernel } from '../../utils/native-dsp-kernel.js';
import { createSlew } from '../../utils/slew.js';

const knobs = [
    ['drive', 'Drive', 0.25],
    ['comp', 'Comp', 0],
    ['hiCut', 'Hi Cut', 1],
    ['gate', 'Gate', 0],
    ['mix', 'Mix', 1],
    ['outLvl', 'Level', 0.8]
].map(([id, label, value]) => ({ id, label, param: id, min: 0, max: 1, default: value, small: true }));
const inputsSpec = [
    ['inL', 'L', 'audio'],
    ['inR', 'R', 'audio'],
    ['sidechain', 'Key', 'audio'],
    ['driveCV', 'Drive', 'cv'],
    ['hiCutCV', 'Hi Cut', 'cv'],
    ['mixCV', 'Mix', 'cv']
];
const lowCuts = [0, 40, 80, 150, 300];
const latency = OVERSAMPLE_LATENCY * 1.5;
const quietState = (value) => Math.abs(value) < 1e-24 ? 0 : value;
const finite = (value) => (Number.isFinite(value) ? value : 0);
const slopeMin = [0.1, 0.35, 0.65, 1.8],
    slopeMax = [0.95, 1.8, 2.1, 5.5];
const bias = 0.72,
    tubeIdle = Math.tanh(bias);
function transfer(x, mode) {
    if (mode === 1) return Math.tanh(x + bias) - tubeIdle;
    if (mode === 2) {
        const square = x * x;
        return x / Math.sqrt(Math.sqrt(1 + square * square));
    }
    return Math.tanh(x);
}
// Fixed reference calibration preserves a quiet hit's dynamics. An adaptive
// wet-level matcher would undo the pumping the compressor is intended to make.
const steps = 96;
const gains = slopeMin.map((lo, mode) => {
    const table = new Float64Array(steps + 1);
    for (let d = 0; d <= steps; d++) {
        const slope = lo + ((slopeMax[mode] - lo) * d) / steps;
        let power = 0,
            mean = 0;
        for (let i = 0; i < 128; i++) {
            const y = transfer(slope * Math.sin((2 * Math.PI * i) / 128), mode);
            power += (y * y) / 128;
            mean += y / 128;
        }
        table[d] = Math.SQRT2 / Math.sqrt(power - mean * mean);
    }
    return table;
});

function createColor() {
    const weights = new Float64Array(4),
        slopes = new Float64Array(4),
        levels = new Float64Array(4);
    let settled = 0,
        lastDrive = -1;
    return {
        brightnessLoss: 0,
        prepare(drive, mode, step, first) {
            if (!first && settled === mode && drive === lastDrive) return;
            lastDrive = drive;
            const pos = drive * steps,
                index = Math.min(steps - 1, Math.floor(pos));
            // Walking the full weight vector also handles a new switch movement
            // halfway through a previous fade without discontinuing the waveform.
            const remaining = 1 - weights[mode];
            const fraction = remaining > step ? step / remaining : 1;
            for (let m = 0; m < 4; m++) {
                const target = Number(m === mode);
                weights[m] = first || fraction === 1 ? target : weights[m] + fraction * (target - weights[m]);
                slopes[m] = 0.5 * (slopeMin[m] + drive * (slopeMax[m] - slopeMin[m]));
                levels[m] =
                    weights[m] * (gains[m][index] + (pos - index) * (gains[m][index + 1] - gains[m][index]));
            }
            settled = weights[mode] === 1 ? mode : -1;
            this.brightnessLoss = 0.1 * weights[1] + 0.58 * weights[2] + 0.86 * weights[3];
        },
        process(x) {
            if (settled >= 0) return levels[settled] * transfer(slopes[settled] * x, settled);
            let value = 0;
            for (let m = 0; m < 4; m++) if (weights[m] > 0) value += levels[m] * transfer(slopes[m] * x, m);
            return value;
        }
    };
}

function createChannel(sampleRate, color, native, side) {
    const host = native ? null : createOversampler2x();
    const inner = native ? null : createOversampler2x();
    const dry = new Float32Array(latency);
    const drivePole = Math.tan((Math.PI * 1900) / sampleRate);
    const driveBand = drivePole / (1 + drivePole);
    const dcRate = 1 - Math.exp((-2 * Math.PI * 10) / sampleRate);
    let cursor = 0,
        bass = 0,
        emphasis = 0,
        s1 = 0,
        s2 = 0,
        dc = 0,
        railBias = 0;
    function colorPair(x) {
        const even = inner.up(x);
        return inner.down(color.process(even), color.process(inner.odd));
    }
    function jsColor(input) {
        const even = host.up(input);
        return host.down(colorPair(even), colorPair(host.odd));
    }
    const frame = native ? new Float64Array(native.memory.buffer, native.warm_frame(), 4) : null;
    function nativeColor(input) {
        native.warm_up(side, input);
        return native.warm_down(side,
            color.process(frame[0]), color.process(frame[1]), color.process(frame[2]), color.process(frame[3]));
    }
    const renderColor = native ? nativeColor : jsColor;
    return {
        lowCut(x, coefficient, amount) {
            bass += coefficient * (x - bass);
            return x - amount * bass;
        },
        wet(x, a1, a2, a3) {
            const increment = driveBand * (x - emphasis);
            const lowBand = emphasis + increment;
            emphasis = lowBand + increment;
            const y = renderColor(x + color.brightnessLoss * (lowBand - x));
            // Topology-preserving Butterworth low pass tolerates fast cutoff CV.
            const delta = y - s2,
                band = a1 * s1 + a2 * delta,
                low = s2 + a2 * s1 + a3 * delta;
            s1 = 2 * band - s1;
            s2 = 2 * low - s2;
            return low;
        },
        output(input, wet, mix, level) {
            const aligned = dry[cursor];
            dry[cursor] = input;
            if (++cursor === latency) cursor = 0;
            dc += dcRate * (wet - dc);
            const dryVolts = level * (1 - mix) * aligned;
            const wetVolts = level * mix * (wet - dc);
            // A hot dry signal can exceed either rail on its own. Correct only
            // the additional offset from the wet signal, in output-voltage units.
            const attainable = clamp(dryVolts, -5, 5) + wetVolts;
            const correctionLimit = 5 * mix;
            const correction = clamp(railBias, -correctionLimit, correctionLimit);
            const output = clamp(dryVolts + wetVolts - correction, -5, 5);
            railBias = clamp(correction + dcRate * (output - attainable), -correctionLimit, correctionLimit);
            return Math.abs(output) < 2 ** -126 ? 0 : output;
        },
        clearQuietState() {
            bass = quietState(bass);
            emphasis = quietState(emphasis);
            if (Math.abs(s1) < 1e-24 && Math.abs(s2) < 1e-24) s1 = s2 = 0;
            dc = quietState(dc);
            railBias = quietState(railBias);
        },
        reset() {
            dry.fill(0);
            host?.reset();
            inner?.reset();
            cursor = bass = emphasis = s1 = s2 = dc = railBias = 0;
        }
    };
}

export default {
    id: 'warm',
    name: 'WARM',
    hp: 6,
    category: 'effect',
    color: 'module-color-three',
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const inputs = Object.fromEntries(inputsSpec.map(([id]) => [id, new Float32Array(bufferSize)]));
        const params = { ...Object.fromEntries(knobs.map((k) => [k.id, k.default])), distType: 0, loCut: 0 };
        const slew = Object.fromEntries(knobs.map((k) => [k.id, createSlew({ sampleRate, timeMs: 8 })]));
        const lowPole = createSlew({ sampleRate, timeMs: 8 }),
            lowAmount = createSlew({ sampleRate, timeMs: 8 });
        const native = createNativeDspKernel();
        const color = createColor();
        const left = createChannel(sampleRate, color, native, 0);
        const right = createChannel(sampleRate, color, native, 1);
        const outL = new Float32Array(bufferSize),
            outR = new Float32Array(bufferSize),
            leds = { gr: 0 };
        const time = (ms) => 1 - Math.exp(-1000 / (ms * sampleRate));
        const powerCoeff = time(8),
            compAtk = time(7),
            compRel = time(115);
        const gateEnvCoeff = time(8),
            gateAtk = time(3),
            gateRel = time(55);
        const modeStep = 1 / (0.008 * sampleRate);
        let rightPatched = false,
            keyPatched = false,
            first = true,
            rmsPower = 0,
            reduction = 0,
            gatePower = 0,
            gateGain = 1;
        let lastStrength = -1, kneeFloorPower = 0, compSlope = 0, makeupGain = 1;
        let lastCut = -1,
            a1 = 0,
            a2 = 0,
            a3 = 0;
        return {
            inputs,
            outputs: { outL, outR },
            params,
            leds,
            onInputConnected(port) {
                if (port === 'inR') rightPatched = true;
                if (port === 'sidechain') keyPatched = true;
            },
            onInputDisconnected(port) {
                if (port === 'inR') rightPatched = false;
                if (port === 'sidechain') keyPatched = false;
            },
            process() {
                const mode = Math.round(clamp(finite(params.distType), 0, 3));
                const lowHz = lowCuts[Math.round(clamp(finite(params.loCut), 0, 4))];
                const lowCoeff = 1 - Math.exp((-2 * Math.PI * Math.max(40, lowHz)) / sampleRate);
                const lowOn = Number(lowHz > 0);
                const comp = clamp(finite(params.comp)),
                    gate = clamp(finite(params.gate));
                const drive = clamp(finite(params.drive)),
                    cut = clamp(finite(params.hiCut));
                const mix = clamp(finite(params.mix)),
                    level = clamp(finite(params.outLvl));
                if (first) {
                    for (const knob of knobs) slew[knob.id].reset(clamp(finite(params[knob.id])));
                    lowPole.reset(lowCoeff);
                    lowAmount.reset(lowOn);
                }
                let maxReduction = 0;
                for (let i = 0; i < bufferSize; i++) {
                    const l = clamp(finite(inputs.inL[i]), -5, 5),
                        r = rightPatched ? clamp(finite(inputs.inR[i]), -5, 5) : l;
                    const pole = lowPole.process(lowCoeff),
                        hpMix = lowAmount.process(lowOn);
                    const lowL = left.lowCut(l, pole, hpMix),
                        lowR = right.lowCut(r, pole, hpMix);
                    const key = clamp(finite(inputs.sidechain[i]), -5, 5);
                    const keyPower = keyPatched ? key * key : (lowL * lowL + lowR * lowR) * 0.5;
                    rmsPower += powerCoeff * (keyPower - rmsPower);
                    const strength = slew.comp.process(comp);
                    let gain = 1;
                    if (strength > 0.000001 || reduction > 0.000001) {
                        if (strength !== lastStrength) {
                            // Bypass the logarithm only with 3 dB of margin below the knee.
                            kneeFloorPower = 0.5 * 25 * 10 ** ((-7 - 23 * strength) / 10);
                            compSlope = 1 - 1 / (1 + 9 * strength);
                            makeupGain = 10 ** (6 * strength / 20);
                            lastStrength = strength;
                        }
                        let demand = 0;
                        if (rmsPower > kneeFloorPower) {
                            const over = 10 * Math.log10(rmsPower / 25) + 4 + 23 * strength;
                            demand = compSlope * (over <= -3 ? 0 : over >= 3 ? over : (over + 3) ** 2 / 12);
                        }
                        reduction += (demand > reduction ? compAtk : compRel) * (demand - reduction);
                        gain = reduction === 0 ? makeupGain : 10 ** ((6 * strength - reduction) / 20);
                    }
                    maxReduction = Math.max(maxReduction, reduction);
                    const amount = clamp(slew.drive.process(drive) + finite(inputs.driveCV[i]) * 0.2);
                    color.prepare(amount, mode, modeStep, first && i === 0);
                    const cutoff = clamp(slew.hiCut.process(cut) + finite(inputs.hiCutCV[i]) * 0.2);
                    if (cutoff !== lastCut) {
                        const hz = Math.min(0.45 * sampleRate, 70 * (20000 / 70) ** cutoff);
                        const g = Math.tan((Math.PI * hz) / sampleRate);
                        a1 = 1 / (1 + g * (g + Math.SQRT2));
                        a2 = g * a1;
                        a3 = g * a2;
                        lastCut = cutoff;
                    }
                    const wetL = left.wet(gain * lowL, a1, a2, a3),
                        wetR = right.wet(gain * lowR, a1, a2, a3);
                    gatePower += gateEnvCoeff * (0.5 * (wetL * wetL + wetR * wetR) - gatePower);
                    const gateSetting = slew.gate.process(gate);
                    // The quiet end is an expander knee with a continuously
                    // opening gain; a zero threshold is the fully open position.
                    const threshold = 0.75 * gateSetting * gateSetting;
                    const gateTarget = threshold === 0 ? 1 : clamp(gatePower / (threshold * threshold));
                    gateGain += (gateTarget > gateGain ? gateAtk : gateRel) * (gateTarget - gateGain);
                    const blend = clamp(slew.mix.process(mix) + finite(inputs.mixCV[i]) * 0.2);
                    const trim = slew.outLvl.process(level) / 0.8;
                    outL[i] = left.output(l, wetL * gateGain, blend, trim);
                    outR[i] = right.output(r, wetR * gateGain, blend, trim);
                }
                left.clearQuietState();
                right.clearQuietState();
                rmsPower = quietState(rmsPower);
                gatePower = quietState(gatePower);
                gateGain = quietState(gateGain);
                leds.gr = clamp(maxReduction / 24);
                first = false;
            },
            reset() {
                native?.warm_reset();
                left.reset();
                right.reset();
                for (const input of Object.values(inputs)) input.fill(0);
                outL.fill(0);
                outR.fill(0);
                rmsPower = reduction = gatePower = leds.gr = 0;
                gateGain = 1;
                lastCut = -1;
                first = true;
            }
        };
    },
    ui: {
        knobs,
        leds: ['gr'],
        switches: [
            {
                id: 'distType',
                param: 'distType',
                label: 'Color',
                positions: ['Boost', 'Tube', 'Fuzz', 'Square'],
                default: 0
            },
            {
                id: 'loCut',
                param: 'loCut',
                label: 'Lo Cut',
                positions: ['Off', '40', '80', '150', '300'],
                default: 0
            }
        ],
        inputs: inputsSpec.map(([id, label, signal]) => ({
            id,
            label,
            signal,
            port: id,
            voltage: { min: -5, max: 5, normal: 0 }
        })),
        outputs: ['L', 'R'].map((label) => ({
            id: 'out' + label,
            port: 'out' + label,
            label,
            signal: 'audio'
        })),
        socketLayout: {
            className: 'socket-rows',
            columns: [
                { label: 'In', columns: 3, ports: ['inL', 'inR', 'sidechain'] },
                { label: 'CV', columns: 3, ports: ['driveCV', 'hiCutCV', 'mixCV'] },
                { label: 'Out', columns: 2, ports: ['outL', 'outR'] }
            ]
        }
    }
};
