import { clamp } from '../../utils/math.js';
import { wrapPhase } from '../../utils/oscillator.js';
import { createLinearCircularReader } from '../../utils/interpolation.js';
import { createOversampler2x } from '../../utils/oversampling.js';

const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const quiet = value => Math.abs(value) < 1e-24 ? 0 : value;

const defaults = {
    root: 0.4, spread: 0.35, morph: 0.3, scan: 0.35, seed: 7,
    tone: 0.65, time: 0.4, form: 0.4, feedback: 0.45,
    source: 0.7, mix: 0.35, level: 0.8, engine: 0
};

function createSpace(sampleRate, side) {
    const lines = Array.from({ length: 4 }, () => {
        const memory = new Float32Array(Math.ceil(sampleRate * 0.55) + 2);
        return { memory, read: createLinearCircularReader(memory), echoBase: 0, combSpread: 0, target: 2, delay: 2, loss: 0, dc: 0 };
    });
    const diffuser = new Float32Array(Math.max(1, Math.round(sampleRate * (side ? 0.0117 : 0.0079))));
    const saturator = createOversampler2x();
    const dcRate = 1 - Math.exp(-2 * Math.PI * 7 / sampleRate);
    const glide = 1 - Math.exp(-1 / (sampleRate * 0.008));
    let write = 0, diffuseIndex = 0, toneState = 0, outDC = 0;
    let lastForm = NaN, lastEcho, lastPeriod, lastEngine;
    return {
        setTaps(seed) {
            for (let i = 0; i < lines.length; i++) {
                const tap = seed[i + 4 * side];
                lines[i].echoBase = 0.77 + 0.28 * tap;
                lines[i].combSpread = i * 0.47 + 0.32 * tap;
            }
            lastForm = NaN;
        },
        process(input, vca, cutoff, echo, period, engine, form, feedback, mix, level) {
            toneState = quiet(toneState + cutoff * (input - toneState));
            const dry = toneState * vca;
            const updateTaps = form !== lastForm || echo !== lastEcho || engine !== lastEngine || (engine !== 0 && period !== lastPeriod);
            lastForm = form; lastEcho = echo; lastPeriod = period; lastEngine = engine;
            let wet = 0;
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (updateTaps) {
                    const echoDelay = echo * (line.echoBase + form * i * 0.048);
                    let target = echoDelay;
                    if (engine !== 0) {
                        const combDelay = period / (1 + form * line.combSpread);
                        target += engine * (combDelay - echoDelay);
                    }
                    line.target = clamp(target, 2, line.memory.length - 2);
                }
                line.delay += glide * (line.target - line.delay);
                const delayed = line.read(write - line.delay);
                line.loss = quiet(line.loss + cutoff * (delayed - line.loss));
                line.dc = quiet(line.dc + dcRate * (line.loss - line.dc));
                line.memory[write] = quiet(dry + feedback * (line.loss - line.dc));
                wet += delayed * 0.25;
            }
            write = (write + 1) % lines[0].memory.length;
            const delayed = diffuser[diffuseIndex];
            const gain = form * 0.64;
            const diffused = quiet(delayed - gain * wet);
            diffuser[diffuseIndex] = quiet(wet + gain * diffused);
            diffuseIndex = (diffuseIndex + 1) % diffuser.length;
            wet += form * (diffused - wet);
            const inputV = dry + mix * (wet - dry);
            const even = saturator.up(inputV);
            const output = quiet(saturator.down(4.75 * Math.tanh(even / 4.75), 4.75 * Math.tanh(saturator.odd / 4.75)));
            outDC = quiet(outDC + dcRate * (output - outDC));
            return clamp(quiet((output - outDC) * level), -5, 5);
        },
        reset() {
            for (const line of lines) {
                line.memory.fill(0); line.delay = 2; line.loss = line.dc = 0;
            }
            diffuser.fill(0); saturator.reset();
            write = diffuseIndex = toneState = outDC = 0;
        }
    };
}

const knobs = [
    ['root', 'Root'], ['spread', 'Spread'], ['morph', 'Morph'], ['scan', 'Scan'],
    ['seed', 'Seed'], ['tone', 'Tone'], ['time', 'Time'], ['form', 'Form'],
    ['feedback', 'Feed'], ['source', 'Source'], ['mix', 'Mix'], ['level', 'Level']
].map(([param, label]) => ({
    id: param, label, param, min: param === 'feedback' ? -1 : 0, max: param === 'seed' ? 31 : 1,
    ...(param === 'seed' ? { step: 1 } : {}), default: defaults[param]
}));
const inputs = [
    ['vOct', 'V/Oct', -8, 8], ['spreadCv', 'Spread', -5, 5], ['morphCv', 'Morph', -5, 5],
    ['scanCv', 'Scan', -5, 5], ['formCv', 'Form', -5, 5], ['levelCv', 'VCA', 0, 5],
    ['inL', 'In L', -5, 5], ['inR', 'In R', -5, 5]
].map(([port, label, min, max]) => ({
    id: port, label, port, signal: port.startsWith('in') ? 'audio' : 'cv',
    voltage: { min, max, normal: port === 'levelCv' ? 5 : 0 }
}));

export default {
    id: 'drone-voice', name: 'DRONE VOICE', hp: 10, color: 'module-color-eight', category: 'voice',
    css: `
        .module-type-drone-voice .jack-row:has(.knob) {
            display: grid;
            grid-template-columns: repeat(4, minmax(0, 1fr));
            width: 100%;
        }
        .module-type-drone-voice .socket-split {
            justify-content: space-around;
        }
    `,
    ui: {
        socketLayout: {
            label: 'I/O',
            columns: [
                { label: 'Audio', ports: ['inL', 'inR'], columns: 1 },
                { label: 'CV', ports: ['vOct', 'spreadCv', 'morphCv', 'scanCv', 'formCv', 'levelCv'], columns: 3 },
                { label: 'Out', ports: ['outL', 'outR'], columns: 1 }
            ]
        },
        leds: ['left', 'right'], knobs,
        switches: [{ id: 'engine', label: 'Engine', param: 'engine', positions: ['Swarm', 'Metal'], default: 0 }],
        inputs,
        outputs: ['outL', 'outR'].map((port, i) => ({ id: port, label: i ? 'Out R' : 'Out L', port, signal: 'audio' }))
    },
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const ports = Object.fromEntries(inputs.map(({ port, voltage }) => [port, new Float32Array(bufferSize).fill(voltage.normal)]));
        const outL = new Float32Array(bufferSize), outR = new Float32Array(bufferSize);
        const left = createSpace(sampleRate, 0), right = createSpace(sampleRate, 1);
        const phases = new Float64Array(8), frequencies = new Float64Array(8);
        const offsets = new Float64Array(8), taps = new Float64Array(8);
        const ratios = new Float64Array(8), weights = new Float64Array(8);
        const targetRatios = new Float64Array(8), targetWeights = new Float64Array(8);
        const partials = [0, 0, 0, 1, 1, 2, 3, 5];
        const k = 1 - Math.exp(-1 / (sampleRate * 0.008));
        const controls = { ...defaults };
        const leds = { left: 0, right: 0 };
        let seed = -1, tick = 0, initialized = false, vca = 1;
        let lastMorph = NaN, lastSpread, lastScan = NaN;

        function setSeed(value) {
            seed = value;
            lastMorph = NaN;
            let word = Math.imul(seed + 1, 2654435761) >>> 0;
            for (let i = 0; i < offsets.length; i++) {
                word = (Math.imul(word, 1664525) + 1013904223) >>> 0;
                offsets[i] = word / 4294967296 * 2 - 1;
                word = (Math.imul(word, 1664525) + 1013904223) >>> 0;
                taps[i] = word / 4294967296;
            }
            left.setTaps(taps);
            right.setTaps(taps);
        }

        return {
            params: { ...defaults }, inputs: ports, outputs: { outL, outR }, leds,
            getVoiceFrequencies() { return Array.from(frequencies); },
            process() {
                const p = this.params;
                const selected = Math.round(clamp(p.seed, 0, 31));
                if (selected !== seed) setSeed(selected);
                const base = 16.35 * 2 ** (5 * clamp(p.root));
                const cutoff = 1 - Math.exp(-2 * Math.PI * Math.min(sampleRate * 0.4, 180 * 100 ** clamp(p.tone)) / sampleRate);
                const echo = sampleRate * (0.028 + 0.34 * clamp(p.time) ** 2);
                const feedback = clamp(p.feedback, -1, 1), engine = clamp(p.engine);
                const source = clamp(p.source), mix = clamp(p.mix), level = clamp(p.level);
                if (!initialized) {
                    Object.assign(controls, p);
                    controls.root = base; controls.tone = cutoff; controls.time = echo;
                    vca = clamp(finite(ports.levelCv[0], 5) / 5);
                }
                let peakL = 0, peakR = 0;
                for (let i = 0; i < bufferSize; i++) {
                    controls.root += k * (base - controls.root);
                    controls.time += k * (echo - controls.time);
                    controls.tone += k * (cutoff - controls.tone);
                    controls.form += k * (clamp(p.form + finite(ports.formCv[i]) / 5) - controls.form);
                    controls.feedback += k * (feedback - controls.feedback);
                    controls.engine += k * (engine - controls.engine);
                    controls.source += k * (source - controls.source);
                    controls.mix += k * (mix - controls.mix);
                    controls.level += k * (level - controls.level);
                    vca += k * (clamp(finite(ports.levelCv[i], 5) / 5) - vca);
                    const hz = clamp(controls.root * 2 ** clamp(finite(ports.vOct[i]), -8, 8), 0.05, sampleRate * 0.44);
                    if (tick === 0) {
                        const morph = clamp(p.morph + finite(ports.morphCv[i]) / 5);
                        const spread = clamp(p.spread + finite(ports.spreadCv[i]) / 5);
                        const scan = clamp(p.scan + finite(ports.scanCv[i]) / 5);
                        if (morph !== lastMorph || spread !== lastSpread) {
                            targetRatios[0] = 1;
                            for (let v = 1; v < 8; v++) targetRatios[v] = (1 + partials[v] * morph) * (1 + 0.032 * spread * offsets[v]);
                            lastMorph = morph;
                            lastSpread = spread;
                        }
                        if (scan !== lastScan) {
                            targetWeights[0] = 1;
                            for (let v = 1; v < 8; v++) targetWeights[v] = 0.12 + 0.64 * (0.5 + 0.5 * Math.cos(2 * Math.PI * (scan - (v - 1) / 7)));
                            lastScan = scan;
                        }
                        if (!initialized) { ratios.set(targetRatios); weights.set(targetWeights); }
                    }
                    initialized = true;
                    tick = (tick + 1) & 7;
                    let a = 0, b = 0;
                    for (let v = 0; v < 8; v++) {
                        ratios[v] += k * (targetRatios[v] - ratios[v]);
                        weights[v] += k * (targetWeights[v] - weights[v]);
                        const freq = hz * ratios[v];
                        frequencies[v] = freq;
                        // Fade partials out before Nyquist instead of folding or pinning them.
                        const gain = clamp((0.48 - freq / sampleRate) * 20);
                        const sine = Math.sin(2 * Math.PI * phases[v]) * weights[v] * gain;
                        phases[v] = wrapPhase(phases[v] + freq / sampleRate);
                        a += (v === 0 || v % 2 ? 1 : 0.35) * sine;
                        b += (v === 0 || !(v % 2) ? 1 : 0.35) * sine;
                    }
                    const period = sampleRate / hz * (0.7 + 1.6 * controls.time / sampleRate);
                    const feed = controls.feedback * 0.915;
                    outL[i] = left.process(finite(ports.inL[i]) + a * controls.source * 1.8, vca, controls.tone, controls.time, period, controls.engine, controls.form, feed, controls.mix, controls.level);
                    outR[i] = right.process(finite(ports.inR[i]) + b * controls.source * 1.8, vca, controls.tone, controls.time, period, controls.engine, controls.form, feed, controls.mix, controls.level);
                    peakL = Math.max(peakL, Math.abs(outL[i])); peakR = Math.max(peakR, Math.abs(outR[i]));
                }
                leds.left = peakL / 5; leds.right = peakR / 5;
            },
            reset() {
                phases.fill(0); frequencies.fill(0); ratios.fill(0); weights.fill(0);
                left.reset(); right.reset(); seed = -1; tick = 0; initialized = false; vca = 1;
                Object.assign(controls, defaults);
                for (const { port, voltage } of inputs) ports[port].fill(voltage.normal);
                outL.fill(0); outR.fill(0); leds.left = leds.right = 0;
            }
        };
    }
};
