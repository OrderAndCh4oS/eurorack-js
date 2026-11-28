import { clamp } from '../../utils/math.js';
import { polyBlep, wrapPhase } from '../../utils/oscillator.js';
import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';

const defaults = {
    pitch: 0.2,
    morph: 0.12,
    harm: 0.48,
    fold: 0.15,
    attack: 0.08,
    decay: 0.48,
    noise: 0.12,
    mode: 0
};
const controls = ['pitch', 'morph', 'harm', 'fold', 'attack', 'decay', 'noise'];
const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const sine = Float32Array.from({ length: 2049 }, (_, i) => Math.sin((2 * Math.PI * i) / 2048));
const struck = [1, 1.56, 2.29, 3.64, 5.85, 8.71];
const metal = [1, 1.43, 2.16, 2.91, 4.27, 6.79];
const stretchedMetal = [1, 2.37, 3.82, 5.49, 7.61, 10.68];
const upperLevel = [1, 0.57, 0.43, 0.35, 0.28, 0.22];

function sinCycle(phase) {
    const position = wrapPhase(phase) * 2048;
    const base = Math.floor(position),
        i = base & 2047;
    return sine[i] + (sine[i + 1] - sine[i]) * (position - base);
}

function wave(phase, inc, morph) {
    const s = sinCycle(phase);
    // As the next harmonic approaches Nyquist the mode converges to its fundamental.
    const bright = clamp((0.46 - 2 * inc) * 10);
    if (morph === 0 || bright === 0) return s;
    const half = wrapPhase(phase + 0.5);
    const tri = 1 - 4 * Math.abs(wrapPhase(phase + 0.25) - 0.5);
    const t = morph * 3;
    if (t <= 1) return s + (tri - s) * t * bright;
    const ramp = 2 * half - 1 - polyBlep(half, inc);
    const square = (phase < 0.5 ? 1 : -1) + polyBlep(phase, inc) - polyBlep(half, inc);
    const shape = t <= 2 ? tri + (ramp - tri) * (t - 1) : ramp + (square - ramp) * (t - 2);
    return s + bright * (shape - s);
}

const cv = (id, label, signal = 'cv', min = -5, max = 5, normal = 0) => ({
    id,
    port: id,
    label,
    signal,
    voltage: { min, max, normal }
});

export default {
    id: 'anvil',
    name: 'ANVIL',
    hp: 8,
    category: 'voice',
    color: 'module-color-eight',
    css: `.module-type-anvil .jack-label {font-size:8px;}`,
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const out = new Float32Array(bufferSize);
        const ports = Object.fromEntries(
            ['trig', 'vel', 'vOct', 'morphCV', 'harmCV', 'foldCV', 'decayCV'].map((id) => [
                id,
                new Float32Array(bufferSize)
            ])
        );
        ports.vel.fill(10);
        const params = { ...defaults },
            leds = { active: 0 };
        const smooth = new Float64Array(controls.length),
            targets = new Float64Array(controls.length);
        const phases = new Float64Array(6),
            envelopes = new Float64Array(6);
        const aligned = new Float64Array(OVERSAMPLE_LATENCY),
            folder = createOversampler2x();
        const slew = -Math.expm1(-1 / (0.008 * sampleRate)),
            dcCoeff = -Math.expm1((-2 * Math.PI * 10) / sampleRate);
        const bendFall = Math.exp(-1 / (0.026 * sampleRate)),
            noiseFall = Math.exp(-1 / (0.012 * sampleRate));
        const fadeFrames = Math.max(1, Math.round(0.0008 * sampleRate));
        let initialized = false,
            high = false,
            playing = false,
            mode = 0,
            velocity = 1;
        let bend = 0,
            attack = 0,
            exciter = 0,
            noiseState = 0,
            random = 1;
        let head = 0,
            dc = 0,
            previous = 0,
            from = 0,
            fade = 0,
            light = 0;

        function strike(vel) {
            from = previous + dc;
            fade = fadeFrames;
            velocity = clamp(finite(vel, 10) / 10);
            mode = Math.round(clamp(finite(params.mode), 0, 2));
            phases.fill(0);
            envelopes.fill(1);
            aligned.fill(0);
            folder.reset();
            head = 0;
            attack = noiseState = 0;
            bend = exciter = 1;
            random = 0x1ab31c7;
            playing = velocity > 0;
            light = playing ? Math.round(0.035 * sampleRate) : 0;
        }

        return {
            params,
            inputs: ports,
            outputs: { out },
            leds,
            process() {
                for (let j = 0; j < controls.length; j++)
                    targets[j] = clamp(finite(params[controls[j]], defaults[controls[j]]));
                if (!initialized) {
                    smooth.set(targets);
                    initialized = true;
                }
                for (let i = 0; i < bufferSize; i++) {
                    for (let j = 0; j < smooth.length; j++) smooth[j] += slew * (targets[j] - smooth[j]);
                    const gate = finite(ports.trig[i]) >= 1;
                    if (gate && !high) strike(ports.vel[i]);
                    high = gate;
                    let sample = 0;
                    if (playing) {
                        const shape = clamp(smooth[1] + finite(ports.morphCV[i]) / 5);
                        const harm = clamp(smooth[2] + finite(ports.harmCV[i]) / 5);
                        const fold = clamp(smooth[3] + finite(ports.foldCV[i]) / 5);
                        const decay = clamp(smooth[5] + finite(ports.decayCV[i]) / 5);
                        const pitch =
                            32.70319566 * 2 ** (5 * smooth[0] + clamp(finite(ports.vOct[i]), -5, 5));
                        const fundamental =
                            pitch * (1 + (mode === 1 ? 2.3 : mode === 0 ? 0.055 : 0.012) * bend);
                        const loss = 6.907755 / (sampleRate * 0.045 * 34.44 ** decay);
                        const attackStep = 4.60517 / (sampleRate * 0.0005 * 100 ** smooth[4]);
                        attack = Math.min(1, attack + (1 - attack) * Math.min(1, attackStep));
                        let body = 0,
                            modulator = 0,
                            weightSum = 0;
                        for (let j = 5; j >= 0; j--) {
                            const ratio =
                                mode === 2
                                    ? metal[j] + (stretchedMetal[j] - metal[j]) * harm
                                    : j + 1 + (struck[j] - j - 1) * harm;
                            const inc = Math.min(0.49, (fundamental * ratio) / sampleRate);
                            const audible = clamp((0.47 - inc) * 16);
                            const weight =
                                j === 0
                                    ? 1
                                    : upperLevel[j] *
                                      (0.12 + 0.88 * velocity) *
                                      ((mode === 2 ? 0.65 : 0.16) + (mode === 0 ? 0.58 : 0.8) * harm);
                            const fm = mode === 1 ? 0.16 * bend : mode === 2 ? 0.11 * harm : 0;
                            const phase = wrapPhase(phases[j] + fm * modulator * clamp((0.3 - inc) * 8));
                            const value = wave(phase, inc, shape);
                            body += weight * audible * envelopes[j] * value;
                            weightSum += weight;
                            modulator = audible * envelopes[j] * sinCycle(phases[j]);
                            phases[j] = wrapPhase(phases[j] + inc);
                            const damping = 1 + j * (mode === 1 ? 0.91 : mode === 2 ? 0.095 : 0.42);
                            envelopes[j] *= Math.max(0, 1 - loss * damping);
                            if (envelopes[j] < 1e-14) envelopes[j] = 0;
                        }
                        random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
                        noiseState += (0.23 + 0.53 * velocity) * (random / 2147483648 - 1 - noiseState);
                        const dry =
                            attack * (body / weightSum + 0.34 * smooth[6] * velocity * exciter * noiseState);
                        const clean = aligned[head];
                        aligned[head] = dry;
                        head = (head + 1) % aligned.length;
                        let shaped = clean;
                        // Only the folder runs at 2×. The clean signal has the same FIR latency.
                        const even = folder.up(dry);
                        if (fold > 1e-5) {
                            const index = (1 + 7 * fold) / (2 * Math.PI);
                            const wet = folder.down(sinCycle(even * index), sinCycle(folder.odd * index));
                            shaped += (wet - clean) * fold;
                        } else folder.down(even, folder.odd);
                        sample = 4.65 * velocity * shaped;
                        if (envelopes[0] === 0 && exciter === 0) playing = false;
                        bend = bend < 1e-14 ? 0 : bend * bendFall;
                        exciter = exciter < 1e-14 ? 0 : exciter * noiseFall;
                    }
                    if (fade > 0) {
                        sample += ((from - sample) * fade) / fadeFrames;
                        fade--;
                    }
                    // Reset the oscillators on a strike. The output servo follows
                    // actual delivered voltage continuously, including short rolls.
                    const delivered = clamp(sample - dc, -5, 5);
                    previous = Math.abs(delivered) < 1e-15 ? 0 : delivered;
                    dc += dcCoeff * previous;
                    if (Math.abs(dc) < 1e-15) dc = 0;
                    out[i] = previous;
                    if (light > 0) light--;
                }
                leds.active = light > 0 || envelopes[0] * velocity > 0.05 ? 1 : 0;
            },
            reset() {
                phases.fill(0);
                envelopes.fill(0);
                aligned.fill(0);
                folder.reset();
                initialized = high = playing = false;
                head = dc = previous = from = fade = light = 0;
                bend = attack = exciter = noiseState = 0;
                random = 1;
                velocity = 1;
                mode = 0;
                for (const x of Object.values(ports)) x.fill(0);
                ports.vel.fill(10);
                out.fill(0);
                leds.active = 0;
            }
        };
    },
    ui: {
        leds: ['active'],
        knobs: controls.map((id) => ({
            id,
            param: id,
            label: id[0].toUpperCase() + id.slice(1),
            min: 0,
            max: 1,
            default: defaults[id],
            small: true
        })),
        switches: [
            { id: 'mode', param: 'mode', label: 'Mode', positions: ['Skin', 'Liquid', 'Metal'], default: 0 }
        ],
        inputs: [
            cv('trig', 'Trig', 'trigger', 0, 10),
            cv('vel', 'Vel', 'cv', 0, 10, 10),
            cv('vOct', 'V/Oct'),
            cv('morphCV', 'Morph'),
            cv('harmCV', 'Harm'),
            cv('foldCV', 'Fold'),
            cv('decayCV', 'Decay')
        ],
        outputs: [cv('out', 'Out', 'audio')],
        socketLayout: {
            className: 'socket-rows',
            columns: [
                { columns: 3, ports: ['trig', 'vel', 'vOct'] },
                { label: 'CV', columns: 4, ports: ['morphCV', 'harmCV', 'foldCV', 'decayCV'] },
                { columns: 1, ports: ['out'] }
            ]
        }
    }
};
