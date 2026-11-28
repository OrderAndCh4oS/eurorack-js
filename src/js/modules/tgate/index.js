import { clamp } from '../../utils/math.js';
import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';

const settings = [
    ['threshold', 'Thrs', -60, 0, -24],
    ['hold', 'Hold', 1, 120, 20],
    ['release', 'Rel', 10, 500, 80],
    ['punch', 'Punch', 0, 1, 0.4],
    ['range', 'Range', -60, 0, -60]
];
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const gainFromDb = (db) => 10 ** (db / 20);
const tiny = 1e-14;
const knee = 2.5,
    width = 5;

// Only the difference from a unity transfer needs to be band-limited. The
// straight path retains the full bandwidth of quiet snares and open hi-hats.
function kneeResidual(x) {
    const magnitude = Math.abs(x);
    if (magnitude <= knee) return 0;
    if (magnitude >= knee + width) return Math.sign(x) * 5 - x;
    const excess = magnitude - knee;
    return (-Math.sign(x) * excess * excess) / (2 * width);
}

// Integral of the odd residual. Its slope and curvature meet continuously
// at the two knee boundaries, including repeated/equal high-rate samples.
function integral(x) {
    const excess = Math.abs(x) - knee;
    if (excess <= 0) return 0;
    if (excess < width) return -(excess * excess * excess) / (6 * width);
    const beyond = excess - width;
    return (-width * width) / 6 - 0.5 * beyond * (width + beyond);
}

export default {
    id: 'tgate',
    name: 'TRANSIENT GATE',
    hp: 4,
    category: 'effect',
    color: 'module-color-four',
    css: `.module-type-tgate .jack-row:has(.knob) {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:94%;row-gap:4px;}
        .module-type-tgate .jack-label,.module-type-tgate .knob-label {font-size:8px;}`,
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const params = Object.fromEntries(settings.map((entry) => [entry[0], entry[4]]));
        const input = new Float32Array(bufferSize),
            key = new Float32Array(bufferSize);
        const out = new Float32Array(bufferSize),
            gateOut = new Float32Array(bufferSize);
        const leds = { open: 0 },
            boostDb = 12;
        const slew = -Math.expm1(-1 / (0.008 * sampleRate)),
            opening = -Math.expm1(-1 / (0.00036 * sampleRate));
        const peakFall = Math.exp(-1 / (0.0018 * sampleRate)),
            slowCoeff = -Math.expm1(-1 / (0.011 * sampleRate));
        const dcCoeff = -Math.expm1((-2 * Math.PI * 10) / sampleRate);
        const state = new Float64Array(5),
            target = new Float64Array(5);
        let initialized = false,
            keyed = false,
            open = false;
        let fast = 0,
            slow = 0,
            holdLeft = 0,
            punchLeft = 0,
            punchSamples = 0,
            accent = 0;
        let gain = 0,
            dc = 0;
        const first = createOversampler2x(),
            second = createOversampler2x();
        const third = sampleRate < 88200 ? createOversampler2x() : null;
        const aligned = new Float64Array(OVERSAMPLE_LATENCY * (third ? 1.75 : 1.5));
        const headroomHistory = new Float64Array(aligned.length);
        let write = 0;
        let last = 0,
            lastIntegral = 0;
        function adaa(x) {
            const next = integral(x);
            const delta = x - last;
            const output =
                Math.abs(delta) < 1e-5 ? kneeResidual((last + x) * 0.5) : (next - lastIntegral) / delta;
            last = x;
            lastIntegral = next;
            return output;
        }
        function residualPair(x) {
            if (!third) return adaa(x);
            const even = third.up(x);
            return third.down(adaa(even), adaa(third.odd));
        }
        function residualFour(x) {
            const even = second.up(x);
            return second.down(residualPair(even), residualPair(second.odd));
        }
        function value(j) {
            const [id, , min, max, normal] = settings[j];
            return clamp(finite(params[id], normal), min, max);
        }

        return {
            params,
            inputs: { in: input, key },
            outputs: { out, gateOut },
            leds,
            onInputConnected(port) {
                if (port === 'key') keyed = true;
            },
            onInputDisconnected(port) {
                if (port === 'key') keyed = false;
            },
            process() {
                target[0] = 5 * gainFromDb(value(0));
                target[1] = value(1) * 0.001 * sampleRate;
                // Release is the time to remove 60 dB of the open-to-closed gain error.
                target[2] = -Math.expm1(-6.907755 / (sampleRate * 0.001 * value(2)));
                target[3] = value(3);
                target[4] = gainFromDb(value(4));
                if (!initialized) {
                    state.set(target);
                    gain = state[4];
                    initialized = true;
                }
                for (let i = 0; i < bufferSize; i++) {
                    for (let j = 0; j < state.length; j++) state[j] += slew * (target[j] - state[j]);
                    const sample = clamp(finite(input[i]), -20, 20);
                    const magnitude = Math.abs(keyed ? clamp(finite(key[i]), -10, 10) : sample);
                    fast = Math.max(magnitude, fast * peakFall);
                    slow += slowCoeff * (magnitude - slow);
                    if (fast < tiny) fast = 0;
                    if (slow < tiny) slow = 0;
                    if (!open && fast >= state[0]) {
                        open = true;
                        punchSamples = Math.max(1, Math.round(sampleRate * 0.001 * (2 + 13 * state[3])));
                        punchLeft = punchSamples;
                        const transient = clamp((fast - slow) / Math.max(fast, 0.001));
                        accent = (gainFromDb(boostDb * state[3]) - 1) * transient;
                    }
                    if (open) {
                        if (fast >= state[0] * 0.75) holdLeft = Math.round(state[1]);
                        else if (holdLeft > 0) holdLeft--;
                        else open = false;
                    }
                    const floor = state[4];
                    gain += (open ? opening : state[2]) * ((open ? 1 : floor) - gain);
                    let boost = 1;
                    if (punchLeft > 0) {
                        const amount = punchLeft-- / punchSamples;
                        boost += accent * amount * amount;
                    }
                    const driven = sample * gain * boost;
                    // A near-square, band-limited transient can overshoot its high-rate
                    // plateau after the upper harmonics are removed. Reserve reconstruction
                    // headroom during Punch without attenuating the knee's linear region.
                    const headroom = 1 - 0.38 * (1 - 1 / (1 + 5 * (boost - 1)));
                    const even = first.up(driven / headroom);
                    const residual = first.down(residualFour(even), residualFour(first.odd));
                    const shaped = aligned[write] + headroomHistory[write] * residual;
                    headroomHistory[write] = headroom;
                    aligned[write] = driven;
                    if (++write === aligned.length) write = 0;
                    const centered = clamp(shaped - dc, -5, 5);
                    out[i] = Math.abs(centered) < tiny ? 0 : centered;
                    // Sense the voltage actually emitted, including the rails. An asymmetric
                    // waveform otherwise reacquires bias when only its positive side clips.
                    dc += dcCoeff * out[i];
                    if (Math.abs(dc) < tiny) dc = 0;
                    gateOut[i] = open ? 10 : 0;
                }
                leds.open = open ? 1 : 0;
            },
            reset() {
                initialized = open = false;
                fast = slow = holdLeft = punchLeft = punchSamples = accent = gain = dc = write = 0;
                aligned.fill(0);
                headroomHistory.fill(0);
                last = lastIntegral = 0;
                first.reset();
                second.reset();
                third?.reset();
                input.fill(0);
                key.fill(0);
                out.fill(0);
                gateOut.fill(0);
                leds.open = 0;
            }
        };
    },
    ui: {
        panelLabel: 'T-GATE',
        leds: ['open'],
        knobs: settings.map(([id, label, min, max, normal]) => ({
            id,
            param: id,
            label,
            min,
            max,
            default: normal,
            small: true
        })),
        inputs: [
            { id: 'in', port: 'in', label: 'In', signal: 'audio', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'key', port: 'key', label: 'Key', signal: 'any', voltage: { min: -10, max: 10, normal: 0 } }
        ],
        outputs: [
            { id: 'out', port: 'out', label: 'Out', signal: 'audio', voltage: { min: -5, max: 5 } },
            { id: 'gateOut', port: 'gateOut', label: 'Gate', signal: 'gate', voltage: { min: 0, max: 10 } }
        ]
    }
};
