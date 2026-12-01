import { clamp } from '../../utils/math.js';
import { createOversampler2x } from '../../utils/oversampling.js';
import { createSlew } from '../../utils/slew.js';

const knobs = [
    ['cutoff', 'Cutoff', 0, .55], ['resonance', 'Res', 0, .3], ['drive', 'Drive', 0, .2],
    ['cvAmt', 'CV Amt', -1, 1], ['response', 'SEM Resp', 0, 0]
].map(([id, label, min, value]) => ({ id, label, param: id, min, max: 1, default: value, small: id !== 'cutoff' }));
// Offset one smooth transfer and normalize its small-signal slope to one.
// Both the transfer and its derivative stay continuous through the origin.
const DIODE_BIAS = .24;
const DIODE_ZERO = DIODE_BIAS * (1 / Math.sqrt(1 + DIODE_BIAS ** 2));
const DIODE_SCALE = (1 + DIODE_BIAS ** 2) ** 1.5;
const ports = ['inL', 'inR', 'cutoffCV', 'resCV', 'driveCV'];
const finite = value => Number.isFinite(value) ? value : 0;
const quiet = value => Math.abs(value) < 1e-24 ? 0 : value;

function createChannel(sampleRate, factor) {
    const resampler = createOversampler2x();
    const inner = factor === 4 ? createOversampler2x() : null;
    const state = new Float64Array(4);
    const stages = new Float64Array(4);
    const dcTracking = 1 - Math.exp(-2 * Math.PI * 10 / sampleRate);
    // Roll off ultrasonic drive before it can generate higher intermodulation products.
    const inputTracking = 1 - Math.exp(-2 * Math.PI * 19000 / (sampleRate * factor));
    // At 88.2/96 kHz the final halfband transition is ultrasonic. A 24 kHz
    // Butterworth output pole pair removes residual images near host Nyquist.
    const wideband = sampleRate >= 88200;
    const k = Math.tan(Math.PI * Math.min(24000, .25 * sampleRate) / sampleRate);
    const norm = 1 / (1 + Math.SQRT2 * k + k * k);
    const b0 = k * k * norm, a1 = 2 * (k * k - 1) * norm, a2 = (1 - Math.SQRT2 * k + k * k) * norm;
    const memory = { inputLow: 0, lastLow: 0, band: 0, low: 0, dc: 0, output1: 0, output2: 0 };

    function ladder(input, g, firstG, feedback, diode) {
        // Four monotone trapezoidal stages. Solve u + k*LP(u) = input with
        // the current sample and the product of all four analytic derivatives.
        let lo = input - 9;
        let hi = input + 9;
        let u = clamp(input - feedback * memory.lastLow, lo, hi);
        for (let pass = 0; pass <= 3; pass++) {
            let x = u;
            let derivative = 1;
            for (let j = 0; j < 4; j++) {
                const pole = j === 0 ? firstG : g;
                const argument = diode ? x + DIODE_BIAS : x;
                const gain = 1 / Math.sqrt(1 + argument * argument);
                const curved = diode ? (argument * gain - DIODE_ZERO) * DIODE_SCALE : argument * gain;
                derivative *= pole * gain * gain * gain * (diode ? DIODE_SCALE : 1);
                x = state[j] + pole * (curved - state[j]);
                stages[j] = x;
            }
            const residual = u + feedback * x - input;
            if (Math.abs(residual) < 1e-6 || pass === 3) break;
            if (residual > 0) hi = u;
            else lo = u;
            const candidate = u - residual / (1 + feedback * derivative);
            u = candidate >= lo && candidate <= hi ? candidate : (lo + hi) * .5;
        }
        for (let j = 0; j < 4; j++) state[j] = quiet(2 * stages[j] - state[j]);
        memory.lastLow = quiet(stages[3]);
        return memory.lastLow;
    }

    function sem(input, g, denominator, response) {
        // Trapezoidal SVF with amplitude-dependent band feedback. Solve the
        // scalar band equation before advancing either of the two integrators.
        const rhs = memory.band + g * (input - memory.low);
        let band = rhs / denominator;
        let linearResidual = 0;
        const curve = .55 * g;
        for (let step = 0; step < 2; step++) {
            const square = band * band;
            const base = 1 + square;
            // Clear the common (1+b²)² in F/F' to use a single division.
            const correction = (linearResidual * base + curve * square * band) * base
                / (denominator * base * base + curve * square * (3 + square));
            band -= correction;
            // F' ≥ 1 and |F''| < 2g. A further Newton correction changes
            // the high-pass output, which divides by g, by < 1e−16.
            if (Math.abs(correction) < 1e-8) break;
            linearResidual = denominator * band - rhs;
        }
        const low = memory.low + g * band;
        const previousBand = memory.band;
        memory.band = quiet(2 * band - previousBand);
        memory.low = quiet(2 * low - memory.low);
        if (response === 0) return low;
        const high = (band - previousBand) / g;
        if (response <= .75) return low + (high - low) * response / .75;
        return high + (band - high) * (response - .75) * 4;
    }

    function nonlinearSample(input, mode, g, pole, firstPole, resonance, gain, response) {
        memory.inputLow = quiet(memory.inputLow + inputTracking * (input - memory.inputLow));
        if (mode === 2) return Math.tanh(sem(Math.tanh(memory.inputLow), g, resonance, response) * gain);
        return Math.tanh(ladder(memory.inputLow, pole, firstPole, resonance, mode === 0) * gain);
    }
    function processHalf(input, mode, g, pole, firstPole, resonance, gain, response) {
        if (!inner) return nonlinearSample(input, mode, g, pole, firstPole, resonance, gain, response);
        const even = inner.up(input);
        const a = nonlinearSample(even, mode, g, pole, firstPole, resonance, gain, response);
        const b = nonlinearSample(inner.odd, mode, g, pole, firstPole, resonance, gain, response);
        return inner.down(a, b);
    }
    return {
        state, memory, resampler, inner,
        copyFrom(channel) {
            state.set(channel.state);
            Object.assign(memory, channel.memory);
            resampler.copyFrom(channel.resampler);
            inner?.copyFrom(channel.inner);
        },
        process(volts, mode, g, pole, firstPole, resonance, drive, gain, response) {
            const even = resampler.up(volts / 5 * drive);
            const a = processHalf(even, mode, g, pole, firstPole, resonance, gain, response);
            const b = processHalf(resampler.odd, mode, g, pole, firstPole, resonance, gain, response);
            let shaped = quiet(4 * resampler.down(a, b));
            if (wideband) {
                const low = b0 * shaped + memory.output1;
                memory.output1 = quiet(2 * b0 * shaped - a1 * low + memory.output2);
                memory.output2 = quiet(b0 * shaped - a2 * low);
                shaped = quiet(low);
            }
            memory.dc = quiet(memory.dc + dcTracking * (shaped - memory.dc));
            return clamp(quiet(shaped - memory.dc), -5, 5);
        },
        reset() {
            state.fill(0);
            for (const key in memory) memory[key] = 0;
            resampler.reset();
            inner?.reset();
        }
    };
}

export default {
    id: 'analog-vcf', name: 'ANALOG VCF', hp: 6, color: 'module-color-ten', category: 'filter',
    css: `
        .module-type-analog-vcf .jack-row:has(.knob) { display: grid; grid-template-columns: repeat(2, 1fr); width: 100%; }
        .module-type-analog-vcf .knob-container:has([data-param="cutoff"]) { grid-column: 1 / -1; }
        .module-type-analog-vcf .knob { width: 28px; height: 28px; }
    `,
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const params = Object.fromEntries(knobs.map(k => [k.id, k.default]));
        params.mode = 0;
        const inputs = Object.fromEntries(ports.map(id => [id, new Float32Array(bufferSize)]));
        const outL = new Float32Array(bufferSize), outR = new Float32Array(bufferSize);
        const leds = { active: 0 };
        // Keep the nonlinear solver above 176 kHz at standard rack rates.
        const factor = sampleRate >= 88200 ? 2 : 4;
        const left = createChannel(sampleRate, factor), right = createChannel(sampleRate, factor);
        const slew = Object.fromEntries(knobs.map(k => [k.id, createSlew({ sampleRate, timeMs: 3 })]));
        const fadeStep = 1 / Math.max(1, Math.round(.002 * sampleRate));
        let first = true;
        let rightPatched = false;
        let independentRight = false;
        let currentMode = 0;
        let fade = 1;
        let lastCutoff = -1, lastMode = -1, g = 0, pole = 0, firstPole = 0;

        return {
            params, inputs, outputs: { outL, outR }, leds,
            onInputConnected(port) {
                if (port === 'inR') {
                    // Breaking the normal must preserve the right filter's pre-cable tail.
                    if (!independentRight) right.copyFrom(left);
                    rightPatched = independentRight = true;
                }
            },
            onInputDisconnected(port) { if (port === 'inR') rightPatched = false; },
            process() {
                const target = clamp(Math.round(finite(params.mode)), 0, 2);
                if (first) {
                    currentMode = target;
                    for (const k of knobs) slew[k.id].reset(finite(params[k.id]));
                    first = false;
                }
                const depthTarget = clamp(finite(params.cvAmt), -1, 1);
                const cutoffTarget = clamp(finite(params.cutoff));
                const resonanceTarget = clamp(finite(params.resonance));
                const driveTarget = clamp(finite(params.drive));
                const responseTarget = clamp(finite(params.response));
                let peak = 0;
                for (let i = 0; i < bufferSize; i++) {
                    if (currentMode !== target) {
                        fade = Math.max(0, fade - fadeStep);
                        if (fade === 0) {
                            left.reset();
                            right.reset();
                            independentRight = rightPatched;
                            currentMode = target;
                        }
                    } else fade = Math.min(1, fade + fadeStep);
                    const depth = slew.cvAmt.process(depthTarget);
                    const cutoff = slew.cutoff.process(cutoffTarget) +
                        clamp(finite(inputs.cutoffCV[i]), -5, 5) * depth * (Math.LN2 / Math.log(1000));
                    if (cutoff !== lastCutoff || currentMode !== lastMode) {
                        const hz = clamp(20 * 1000 ** cutoff, 10, sampleRate * .45);
                        g = Math.tan(Math.PI * hz / (sampleRate * factor));
                        pole = g / (1 + g);
                        // The TB-303 bottom capacitor is half-sized. A faster first pole approximates that asymmetry.
                        firstPole = currentMode === 0 ? 2 * g / (1 + 2 * g) : pole;
                        lastCutoff = cutoff;
                        lastMode = currentMode;
                    }
                    const resonance = clamp(slew.resonance.process(resonanceTarget) + finite(inputs.resCV[i]) / 5);
                    const drive = 1 + 4 * clamp(slew.drive.process(driveTarget) + finite(inputs.driveCV[i]) / 5);
                    const response = slew.response.process(responseTarget);
                    // These coefficients are common to both channels and every nonlinear substep.
                    const gain = 1.25 * (currentMode === 2 ? 1 : 1 + resonance) / Math.sqrt(drive);
                    const feedback = currentMode === 2
                        ? 1 + g * (g + (1.8 - 1.68 * resonance))
                        : (currentMode === 0 ? 4.1 : 4.4) * resonance;
                    const inL = clamp(finite(inputs.inL[i]), -5, 5);
                    const inR = rightPatched ? clamp(finite(inputs.inR[i]), -5, 5) : inL;
                    outL[i] = fade * left.process(inL, currentMode, g, pole, firstPole, feedback, drive, gain, response);
                    outR[i] = independentRight
                        ? fade * right.process(inR, currentMode, g, pole, firstPole, feedback, drive, gain, response) : outL[i];
                    peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
                }
                leds.active = peak / 5;
            },
            reset() {
                left.reset();
                right.reset();
                outL.fill(0);
                outR.fill(0);
                for (const id of ports) inputs[id].fill(0);
                first = true;
                independentRight = rightPatched;
                fade = 1;
                lastCutoff = -1;
                leds.active = 0;
            }
        };
    },
    ui: {
        leds: ['active'], knobs,
        switches: [{ id: 'mode', param: 'mode', label: 'Mode', positions: ['Diode', 'Ladder', 'SEM'], default: 0 }],
        inputs: ports.map((id, index) => ({
            id, port: id, label: ['L', 'R', 'Cut', 'Res', 'Drive'][index],
            signal: index < 2 ? 'audio' : 'cv', voltage: { min: -5, max: 5, normal: 0 }
        })),
        outputs: ['L', 'R'].map(label => ({id: 'out' + label, port: 'out' + label, label, signal: 'audio'})),
        socketLayout: { className: 'socket-rows', columns: [
            {label: 'In', columns: 2, ports: ['inL', 'inR']},
            {label: 'Mod', columns: 3, ports: ['cutoffCV', 'resCV', 'driveCV']},
            {label: 'Out', columns: 2, ports: ['outL', 'outR']}
        ] }
    }
};
