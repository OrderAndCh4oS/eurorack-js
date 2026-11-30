import { createOversampler2x } from '../utils/oversampling.js';
import { clamp } from '../utils/math.js';
import { createSlew } from '../utils/slew.js';

export const finite = (x, fallback = 0) => (Number.isFinite(x) ? x : fallback);
export const clean = (x) => (Math.abs(x) < 1e-14 ? 0 : x);
export const envelope = (level, rate) => (level < 1e-8 ? 0 : level * rate);
export const releaseRate = (seconds, sampleRate) => Math.exp(-6.90775527898 / (sampleRate * seconds));

export function drumPanel(knobs, ports, outputs, modes, jackColumns = 3) {
    const inputs = ports.map(([id, label]) => {
        const gate = id === 'trig' || id === 'rimTrig';
        const velocity = id === 'vel';
        return {
            id,
            port: id,
            label,
            signal: gate ? 'trigger' : 'cv',
            voltage: {
                min: gate || velocity ? 0 : -5,
                max: gate || velocity ? 10 : 5,
                normal: velocity ? 10 : 0,
            },
        };
    });
    return {
        leds: ['active'],
        knobs: knobs.map(([id, label, value]) => ({
            id,
            param: id,
            label,
            min: 0,
            max: 1,
            default: value,
            small: true,
        })),
        switches: modes ? [{ id: 'mode', param: 'mode', label: 'Mode', positions: modes, default: 0 }] : [],
        inputs,
        outputs: outputs.map(([id, label]) => ({ id, port: id, label, signal: 'audio' })),
        socketLayout: {
            columns: [{ columns: jackColumns, ports: [...inputs.map((p) => p.id), ...outputs.map((p) => p[0])] }],
        },
    };
}

// UI/DSP defaults and input normals come from one contract. Cache block
// targets, then apply the same 8 ms physical-control slew in each drum.
export function drumControls(ui, sampleRate, bufferSize) {
    const params = Object.fromEntries([...ui.knobs, ...ui.switches].map((k) => [k.id, k.default]));
    const values = { ...params },
        targets = { ...params };
    const slews = ui.knobs.map(() => createSlew({ sampleRate, timeMs: 8 }));
    const keys = ui.knobs.map((k) => k.id);
    const inputs = Object.fromEntries(
        ui.inputs.map((p) => [p.id, new Float32Array(bufferSize).fill(p.voltage.normal)]),
    );
    const outputs = Object.fromEntries(ui.outputs.map((p) => [p.id, new Float32Array(bufferSize)]));
    const leds = { active: 0 };
    let fresh = true,
        moving = false;
    const ledRate = Math.exp(-bufferSize / (0.05 * sampleRate));
    return {
        params,
        inputs,
        outputs,
        leds,
        values,
        begin() {
            for (let j = 0; j < keys.length; j++) {
                const key = keys[j],
                    target = clamp(finite(params[key], ui.knobs[j].default));
                moving ||= targets[key] !== target;
                targets[key] = target;
                if (fresh) {
                    slews[j].reset(target);
                    values[key] = target;
                }
            }
            fresh = false;
        },
        tick() {
            if (!moving) return;
            moving = false;
            for (let j = 0; j < keys.length; j++) {
                const key = keys[j];
                const x = slews[j].process(targets[key]);
                if (Math.abs(x - targets[key]) > 1e-7) {
                    moving = true;
                    values[key] = x;
                } else values[key] = targets[key];
            }
        },
        meter(peak) {
            leds.active = Math.max(peak / 5, clean(leds.active * ledRate));
        },
        reset() {
            for (const p of ui.inputs) inputs[p.id].fill(p.voltage.normal);
            for (const p of ui.outputs) outputs[p.id].fill(0);
            fresh = true;
            moving = false;
            leds.active = 0;
        },
    };
}

export function drumBandpass(sampleRate) {
    let previousHz = -1,
        previousQ = -1,
        integratorGain = 0,
        damping = 1,
        coefficient = 1,
        bandState = 0,
        lowState = 0;
    return {
        high: 0,
        get silent() {
            return bandState === 0 && lowState === 0;
        },
        tune(hz, resonance) {
            if (hz === previousHz && resonance === previousQ) return;
            previousHz = hz;
            previousQ = resonance;
            integratorGain = Math.tan(Math.PI * Math.min(0.44, hz / sampleRate));
            damping = 1 / resonance;
            coefficient = 1 / (1 + integratorGain * (integratorGain + damping));
        },
        process(input) {
            const band = coefficient * (bandState + integratorGain * (input - lowState));
            const low = lowState + integratorGain * band;
            bandState = clean(2 * band - bandState);
            lowState = clean(2 * low - lowState);
            this.high = input - damping * band - low;
            return damping * band;
        },
        reset() {
            bandState = lowState = this.high = 0;
        },
    };
}

export function drumOutput(sampleRate, headroom = 3.8) {
    const dcRate = 1 - Math.exp((-2 * Math.PI * 10) / sampleRate);
    let previous = 0,
        previousRoot = 1,
        dc = 0;
    const outer = createOversampler2x();
    const inner = sampleRate < 88200 ? createOversampler2x() : null;
    // A 49-tap up/down pair spans 48 host frames. Cascading adds 24 more,
    // and the divided difference retains one oversample. Allow a full 96 frames.
    let flushRemaining = 0;
    function shape(x) {
        const root = Math.sqrt(1 + x * x);
        // Rationalized divided difference of sqrt(1+x²), including identical inputs.
        const result = (x + previous) / (root + previousRoot);
        previous = x;
        previousRoot = root;
        return result;
    }
    function half(x) {
        if (!inner) return shape(x);
        const even = inner.up(x);
        return inner.down(shape(even), shape(inner.odd));
    }
    return {
        get silent() {
            return flushRemaining === 0 && dc === 0;
        },
        process(signal, drive) {
            let shaped = 0;
            if (signal !== 0 || flushRemaining > 0) {
                flushRemaining = signal !== 0 ? 96 : flushRemaining - 1;
                const even = outer.up(signal * (1 + 3 * drive));
                shaped = outer.down(half(even), half(outer.odd));
            }
            const volts = shaped * (headroom / (1 + 0.24 * drive));
            dc = clean(dc + dcRate * (volts - dc));
            return clamp(volts - dc, -5, 5);
        },
        reset() {
            previous = dc = 0;
            previousRoot = 1;
            flushRemaining = 0;
            outer.reset();
            inner?.reset();
        },
    };
}
