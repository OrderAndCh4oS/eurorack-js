import { clamp } from '../../utils/math.js';
import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';
import { createSlew } from '../../utils/slew.js';

const midSpan = Math.log(4000 / 150);
const knobs = [
    ['gain', 'Gain', 0, 1, 0.45],
    ['hpf', 'HP Hz', 20, 300, 20],
    ['low', 'Low dB', -12, 12, 0],
    ['midFreq', 'Mid F', 0, 1, Math.log(350 / 150) / midSpan],
    ['midGain', 'Mid dB', -12, 12, 0],
    ['high', 'Hi dB', -12, 12, 0]
].map(([id, label, min, max, value]) => ({ id, label, param: id, min, max, default: value, small: true }));

// Saturating quintic has zero first and second derivatives at either knee.
// Shifting the operating point slightly adds the mic preamp's even harmonics.
function valve(x) {
    const u = clamp(x, -1, 1);
    return u * (1 + u * u * (-2 / 3 + (u * u) / 5));
}
const idle = valve(0.12);
let power = 0,
    mean = 0;
for (let i = 0; i < 128; i++) {
    const y = valve(0.86 * Math.sin((2 * Math.PI * i) / 128) + 0.12) - idle;
    mean += y / 128;
    power += (y * y) / 128;
}
const colorGain = Math.SQRT2 / Math.sqrt(power - mean * mean);
function preamp(x, color) {
    return x + color * (colorGain * (valve(0.43 * x + 0.12) - idle) - x);
}

const flushTiny = (value) => (Math.abs(value) < 1e-24 ? 0 : value);

function biquad() {
    return {
        b0: 1,
        b1: 0,
        b2: 0,
        a1: 0,
        a2: 0,
        z1: 0,
        z2: 0,
        coefficients(b0, b1, b2, a0, a1, a2) {
            this.b0 = b0 / a0;
            this.b1 = b1 / a0;
            this.b2 = b2 / a0;
            this.a1 = a1 / a0;
            this.a2 = a2 / a0;
        },
        process(x) {
            const y = this.b0 * x + this.z1;
            this.z1 = this.b1 * x - this.a1 * y + this.z2;
            this.z2 = this.b2 * x - this.a2 * y;
            if (Math.abs(this.z1) < 1e-24 && Math.abs(this.z2) < 1e-24) this.z1 = this.z2 = 0;
            return y;
        },
        reset() {
            this.z1 = this.z2 = 0;
        }
    };
}

// RBJ shelves, slope 1. At their corner frequency the response in dB is
// exactly half the shelf gain. Share the static trig terms across updates.
function shelf(filter, gain, cos, sin, high) {
    const a = 10 ** (gain / 40),
        sum = a + 1,
        diff = a - 1;
    const root = Math.sqrt(2 * a) * sin;
    const sign = high ? 1 : -1;
    filter.coefficients(
        a * (sum + sign * diff * cos + root),
        -2 * a * (cos * sum + sign * diff),
        a * (sum + sign * diff * cos - root),
        sum - sign * diff * cos + root,
        2 * (sign * diff - sum * cos),
        sum - sign * diff * cos - root
    );
}

const ports = [
    ['in', 'In', 'audio'],
    ['gainCV', 'Gain', 'cv'],
    ['midFreqCV', 'Mid F', 'cv']
];
const finite = (value) => (Number.isFinite(value) ? value : 0);

export default {
    id: 'strip',
    name: 'STRIP',
    hp: 4,
    category: 'effect',
    color: 'module-color-eight',
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const inputs = Object.fromEntries(ports.map(([id]) => [id, new Float32Array(bufferSize)]));
        const params = Object.fromEntries(knobs.map((k) => [k.id, k.default]));
        const slew = Object.fromEntries(knobs.map((k) => [k.id, createSlew({ sampleRate, timeMs: 8 })]));
        const out = new Float32Array(bufferSize),
            leds = { peak: 0 };
        const fir = createOversampler2x();
        const brightness = new Float32Array(OVERSAMPLE_LATENCY);
        const preWarp = Math.tan((Math.PI * 2300) / sampleRate);
        const prePole = preWarp / (1 + preWarp);
        let preBass = 0,
            brightIndex = 0;
        const hp = biquad(),
            low = biquad(),
            high = biquad();
        const hzToRadians = (2 * Math.PI) / sampleRate;
        const lowCos = Math.cos(80 * hzToRadians),
            lowSin = Math.sin(80 * hzToRadians);
        const highAngle = hzToRadians * Math.min(8000, 0.45 * sampleRate);
        const highCos = Math.cos(highAngle),
            highSin = Math.sin(highAngle);
        const dcRate = 1 - Math.exp(-10 * hzToRadians);
        let dc = 0,
            railBias = 0,
            first = true;
        let prevHp, prevLow, prevMid, prevMidGain, prevHigh;
        let midIntegrator1 = 0,
            midIntegrator2 = 0;
        let midG = 0,
            midDamping = 1,
            midBandGain = 0;
        let midA1 = 1,
            midA2 = 0,
            midA3 = 0;
        return {
            inputs,
            outputs: { out },
            params,
            leds,
            process() {
                const gainTarget = clamp(finite(params.gain));
                const hpTarget = clamp(finite(params.hpf), 20, 300);
                const lowTarget = clamp(finite(params.low), -12, 12);
                const freqTarget = clamp(finite(params.midFreq));
                const midTarget = clamp(finite(params.midGain), -12, 12);
                const highTarget = clamp(finite(params.high), -12, 12);
                if (first) {
                    for (const knob of knobs)
                        slew[knob.id].reset(clamp(finite(params[knob.id]), knob.min, knob.max));
                    first = false;
                }
                let peak = 0;
                for (let i = 0; i < bufferSize; i++) {
                    const level = clamp(slew.gain.process(gainTarget) + finite(inputs.gainCV[i]) / 5);
                    const cleanGain = 0.25 + 0.75 * Math.min(1, level / 0.45);
                    const color = Math.max(0, (level - 0.45) / 0.55);
                    const x = clamp(finite(inputs.in[i]), -5, 5) * cleanGain;
                    // Limit ultrasonic harmonics from hard-driving a full-level bright source.
                    // Return the pre-emphasis difference after the same transport delay.
                    const increment = prePole * (x - preBass);
                    const lowBand = preBass + increment;
                    preBass = flushTiny(lowBand + increment);
                    const bright = 0.75 * color * (x - lowBand);
                    const aligned = brightness[brightIndex];
                    brightness[brightIndex] = bright * (1 - 0.4 * color);
                    if (++brightIndex === brightness.length) brightIndex = 0;
                    const even = fir.up(x - bright);
                    let value = aligned + fir.down(preamp(even, color), preamp(fir.odd, color));
                    const cutoff = slew.hpf.process(hpTarget);
                    if (cutoff !== prevHp) {
                        const w = hzToRadians * cutoff,
                            c = Math.cos(w),
                            alpha = Math.sin(w) * Math.SQRT1_2;
                        hp.coefficients((1 + c) / 2, -1 - c, (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha);
                        prevHp = cutoff;
                    }
                    const lg = slew.low.process(lowTarget),
                        hg = slew.high.process(highTarget);
                    if (lg !== prevLow) {
                        shelf(low, lg, lowCos, lowSin, false);
                        prevLow = lg;
                    }
                    if (hg !== prevHigh) {
                        shelf(high, hg, highCos, highSin, true);
                        prevHigh = hg;
                    }
                    const center = clamp(
                        slew.midFreq.process(freqTarget) + (finite(inputs.midFreqCV[i]) * Math.LN2) / midSpan
                    );
                    const mg = slew.midGain.process(midTarget);
                    if (center !== prevMid || mg !== prevMidGain) {
                        if (center !== prevMid) {
                            const hz = Math.min(0.45 * sampleRate, 150 * Math.exp(midSpan * center));
                            midG = Math.tan((Math.PI * hz) / sampleRate);
                            prevMid = center;
                        }
                        if (mg !== prevMidGain) {
                            const amplitude = 10 ** (mg / 40);
                            const q = 0.65 + (1.7 * Math.abs(mg)) / 12;
                            midDamping = 1 / (amplitude * q);
                            midBandGain = (amplitude * amplitude - 1) * midDamping;
                            prevMidGain = mg;
                        }
                        midA1 = 1 / (1 + midG * (midG + midDamping));
                        midA2 = midG * midA1;
                        midA3 = midG * midA2;
                    }
                    // Capacitor-equivalent states retain their meaning when CV jumps
                    // between frequencies. The band mix matches the RBJ peaking curve.
                    const midInput = low.process(hp.process(value));
                    const difference = midInput - midIntegrator2;
                    const band = midA1 * midIntegrator1 + midA2 * difference;
                    const lowBandMid = midIntegrator2 + midA2 * midIntegrator1 + midA3 * difference;
                    midIntegrator1 = 2 * band - midIntegrator1;
                    midIntegrator2 = 2 * lowBandMid - midIntegrator2;
                    if (Math.abs(midIntegrator1) < 1e-24 && Math.abs(midIntegrator2) < 1e-24) {
                        midIntegrator1 = midIntegrator2 = 0;
                    }
                    value = high.process(midInput + midBandGain * band);
                    dc = flushTiny(dc + dcRate * (value - dc));
                    const raw = value - dc;
                    out[i] = flushTiny(clamp(raw - railBias, -5, 5));
                    railBias = flushTiny(railBias + dcRate * (out[i] - raw));
                    peak = Math.max(peak, Math.abs(out[i]));
                }
                leds.peak = peak / 5;
            },
            reset() {
                fir.reset();
                brightness.fill(0);
                preBass = brightIndex = 0;
                hp.reset();
                low.reset();
                midIntegrator1 = midIntegrator2 = 0;
                high.reset();
                for (const input of Object.values(inputs)) input.fill(0);
                out.fill(0);
                dc = railBias = leds.peak = 0;
                first = true;
                prevHp = prevLow = prevMid = prevMidGain = prevHigh = undefined;
            }
        };
    },
    ui: {
        knobs,
        leds: ['peak'],
        inputs: ports.map(([id, label, signal]) => ({
            id,
            label,
            signal,
            port: id,
            voltage: { min: -5, max: 5, normal: 0 }
        })),
        outputs: [{ id: 'out', label: 'Out', port: 'out', signal: 'audio' }],
        socketLayout: {
            className: 'socket-rows',
            columns: [
                { columns: 2, ports: ['in', 'out'] },
                { label: 'CV', columns: 2, ports: ['gainCV', 'midFreqCV'] }
            ]
        }
    }
};
