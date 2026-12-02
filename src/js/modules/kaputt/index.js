/**
 * KAPUTT: a glitch effect ported from the Kaputt web instrument
 * (nader.io/projects/kaputt/). See research/modules/kaputt.md.
 *
 * Everything that reaches the module is written into a twelve-second ring.
 * A time effect is a wrong way of reading that ring back: in a loop, backwards,
 * slowing to a halt, out of order. One time effect sounds at a time (the one
 * pressed last), and four colour effects stack on top of whatever it gives.
 *
 * Twelve pads, each with a button, a gate jack and an amount knob. An effect
 * is on while anyone holds it: the button, its gate, or chaos. That is what
 * lets a hand ride over a sequencer.
 *
 * Timing comes from CLK (one trigger per sixteenth note). With nothing in CLK,
 * the Tempo knob runs an internal clock. Chaos rolls once per sixteenth.
 *
 * The per-sample DSP matches the web engine's audio thread; volts are divided
 * by 5 into its ±1 world and multiplied by 5 on the way out.
 */
import { clamp } from '../../utils/math.js';

const RING_SECONDS = 12;
const TIME_FX = 8;
const STUTTER = 0, RATCHET = 1, REVERSE = 2, TAPE = 3, SCRAMBLE = 4, FREEZE = 5, SKIP = 6, SLOW = 7;
const COMB = 8, RING = 9, CRUSH = 10, GATE = 11;
const COUNT = 12;
const DECLICK = 64;
const VOLTS = 5;
const PAD = 1, JACK = 2, CHAOS = 4;
const GATE_ON = 1, GATE_OFF = 0.5;
const CLOCK_ON = 2.5, CLOCK_OFF = 1;
const CLOCK_LED_SECONDS = 0.03;

const zone = (list, a) => list[Math.min(list.length - 1, Math.floor(a * list.length))];
const sweep = (lo, hi, a) => lo * Math.pow(hi / lo, a);

/** A minor pentatonic from A1 up, so the comb always rings on a note. */
const COMB_HZ = [];
for (let oct = 0; oct < 4; oct++) {
    for (const semi of [0, 3, 5, 7, 10]) COMB_HZ.push(55 * Math.pow(2, (oct * 12 + semi) / 12));
}

/*
 * The twelve effects in pad order, as on the web page. `value` turns the
 * amount (0 to 1) into the number the DSP wants. Lengths are in
 * sixteenth-note steps.
 */
const FX = [
    { id: 'stutter', label: 'Stut', amt: 0.3, weight: 3, value: a => zone([2, 1, 0.5, 0.25, 0.125], a) },
    { id: 'ratchet', label: 'Rtch', amt: 0.5, weight: 2, value: a => 0.92 - 0.42 * a },
    { id: 'reverse', label: 'Rev', amt: 0.5, weight: 2, value: a => zone([0.5, 1, 2], a) },
    { id: 'tape', label: 'Tape', amt: 0.5, weight: 1, value: a => zone([16, 8, 4, 2, 1], a) },
    { id: 'scramble', label: 'Scrm', amt: 0.3, weight: 2, value: a => zone([2, 1, 0.5, 0.25], a) },
    { id: 'freeze', label: 'Frz', amt: 0.4, weight: 1, value: a => sweep(260, 14, a) },
    { id: 'skip', label: 'Skip', amt: 0.45, weight: 2, value: a => sweep(140, 10, a) },
    { id: 'slow', label: 'Slow', amt: 0.5, weight: 1, value: a => zone([0.75, 0.5, 0.25], a) },
    { id: 'comb', label: 'Comb', amt: 0.4, weight: 1, value: a => zone(COMB_HZ, a) },
    { id: 'ring', label: 'Ring', amt: 0.55, weight: 1, value: a => sweep(30, 4000, a) },
    { id: 'crush', label: 'Crsh', amt: 0.6, weight: 2, value: a => a },
    { id: 'gate', label: 'Gate', amt: 0.4, weight: 2, value: a => zone([4, 2, 1, 0.5], a) }
];
const WEIGHT = FX.reduce((sum, f) => sum + f.weight, 0);

const cap = s => s[0].toUpperCase() + s.slice(1);
const AMT = FX.map(f => 'amt' + cap(f.id));
const GATE_IN = FX.map(f => 'g' + cap(f.id));
const LED = FX.map(f => 'led' + cap(f.id));

export default {
    id: 'kaputt',
    name: 'KAPUTT',
    hp: 16,
    color: 'module-color-one',
    category: 'effect',

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const sr = sampleRate;
        const N = Math.ceil(sr * RING_SECONDS);
        const bufL = new Float32Array(N);
        const bufR = new Float32Array(N);

        const inL = new Float32Array(bufferSize);
        const inR = new Float32Array(bufferSize);
        const clk = new Float32Array(bufferSize);
        const chaosCv = new Float32Array(bufferSize);
        // Input identities never change, so the per-sample loop reads these directly.
        const gates = GATE_IN.map(() => new Float32Array(bufferSize));
        const outL = new Float32Array(bufferSize);
        const outR = new Float32Array(bufferSize);
        let rightConnected = false;
        let clockConnected = false;

        const mask = new Uint8Array(COUNT);
        const v = new Float64Array(COUNT);
        const lastPad = new Uint8Array(COUNT);
        const gateHigh = new Uint8Array(COUNT);
        /** Time effects that are down, oldest first. The last one sounds. */
        const order = new Int8Array(TIME_FX);
        let orderLength = 0;
        const grains = [{ j: 0, s: 0, r: 1 }, { j: 0, s: 0, r: 1 }];
        const cbL = new Float32Array(4096);
        const cbR = new Float32Array(4096);
        const clockLedDecay = Math.exp(-bufferSize / (sr * CLOCK_LED_SECONDS));

        // Everything below is reset by resetState().
        let n, cur, step, origin, ticks, sinceTick, lastEdge, clkHigh;
        let a0, k, j, seg, p, base, rev, reps, len;
        let jump, dL, dR, dg, pL, pR;
        let ci, clL, clR, ph, hc, hL, hR, gate;
        let chaosFx, chaosLeft, chaosV, seed, xl, xr;

        /** mulberry32, seeded on reset so chaos repeats exactly. */
        function rand() {
            let t = (seed += 0x6d2b79f5);
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        }

        /** Read the ring at an absolute, possibly fractional, frame into xl/xr. */
        function read(at) {
            const i0 = Math.floor(at);
            const f = at - i0;
            let a = i0 % N;
            if (a < 0) a += N;
            const b = a + 1 === N ? 0 : a + 1;
            xl = bufL[a] + (bufL[b] - bufL[a]) * f;
            xr = bufR[a] + (bufR[b] - bufR[a]) * f;
        }

        /** A time effect takes over at the frame being written now. */
        function begin(i) {
            a0 = n; k = 0; j = 0; p = n;
            if (i === RATCHET) seg = step;
            if (i === SCRAMBLE) j = Infinity;
            if (i === FREEZE) { grains[0].j = Infinity; grains[1].j = -1; }
            if (i === SKIP) {
                len = Math.max(32, (v[SKIP] / 1000) * sr);
                a0 = n - len;
                reps = 2 + Math.floor(rand() * 4);
            }
        }

        function hold(i, bit, on) {
            const was = mask[i] !== 0;
            if (on) mask[i] |= bit; else mask[i] &= ~bit;
            const is = mask[i] !== 0;
            if (was === is) return;
            if (i < TIME_FX) {
                let w = 0;
                for (let r = 0; r < orderLength; r++) if (order[r] !== i) order[w++] = order[r];
                orderLength = w;
                if (is) order[orderLength++] = i;
                const next = orderLength ? order[orderLength - 1] : -1;
                if (next !== cur) {
                    cur = next;
                    jump = true;
                    if (next >= 0) begin(next);
                }
            } else if (is) {
                if (i === CRUSH) hc = 1e9;
                if (i === GATE) gate = 1;
            }
        }

        /** Once per sixteenth: chaos lets go of what it held, or grabs a pad. */
        function tick(chaos) {
            if (chaosFx >= 0 && --chaosLeft <= 0) {
                hold(chaosFx, CHAOS, false);
                chaosFx = -1;
            }
            if (chaosFx < 0 && chaos > 0 && rand() < Math.pow(chaos, 1.4) * 0.75) {
                let pick = rand() * WEIGHT;
                chaosFx = COUNT - 1;
                for (let i = 0; i < COUNT; i++) {
                    pick -= FX[i].weight;
                    if (pick < 0) { chaosFx = i; break; }
                }
                const dice = rand();
                chaosLeft = dice < 0.55 ? 1 : dice < 0.85 ? 2 : 4;
                chaosV = FX[chaosFx].value(rand());
                hold(chaosFx, CHAOS, true);
            }
        }

        function resetState() {
            bufL.fill(0); bufR.fill(0); cbL.fill(0); cbR.fill(0);
            mask.fill(0); v.fill(0); lastPad.fill(0); gateHigh.fill(0);
            order.fill(0); orderLength = 0;
            for (const g of grains) { g.j = 0; g.s = 0; g.r = 1; }
            n = 0; cur = -1; step = sr * 0.125; origin = 0; ticks = 0; sinceTick = 0; lastEdge = -1; clkHigh = false;
            a0 = k = j = seg = p = base = 0; rev = false; reps = 0; len = 0;
            jump = false; dL = dR = dg = pL = pR = 0;
            ci = 0; clL = clR = 0; ph = 0; hc = 0; hL = hR = 0; gate = 1;
            chaosFx = -1; chaosLeft = 0; chaosV = 0; seed = 0x2f6e2b1; xl = xr = 0;
        }
        resetState();

        const params = { tempo: 120, chaos: 0 };
        FX.forEach((f, i) => { params[f.id] = 0; params[AMT[i]] = f.amt; });
        const inputs = { inL, inR, clk, chaosCv };
        GATE_IN.forEach((name, i) => { inputs[name] = gates[i]; });
        const leds = { clock: 0 };
        LED.forEach(name => { leds[name] = 0; });

        return {
            params,
            inputs,
            outputs: { outL, outR },
            leds,

            process() {
                const P = this.params;
                const R = rightConnected ? inR : inL;

                for (let i = 0; i < COUNT; i++) {
                    const value = FX[i].value(clamp(P[AMT[i]], 0, 1));
                    v[i] = chaosFx === i && mask[i] === CHAOS ? chaosV : value;
                    const pad = P[FX[i].id] > 0.5 ? 1 : 0;
                    if (pad !== lastPad[i]) { lastPad[i] = pad; hold(i, PAD, pad === 1); }
                }
                const knobChaos = clamp(P.chaos, 0, 1);
                const bpm = clamp(P.tempo, 40, 240);
                if (!clockConnected) step = (sr * 15) / bpm;
                let clockLed = this.leds.clock * clockLedDecay;

                for (let s = 0; s < bufferSize; s++) {
                    // Gates, sample-accurate, with a little hysteresis.
                    for (let i = 0; i < COUNT; i++) {
                        const g = gates[i][s];
                        if (!gateHigh[i] && g >= GATE_ON) { gateHigh[i] = 1; hold(i, JACK, true); }
                        else if (gateHigh[i] && g < GATE_OFF) { gateHigh[i] = 0; hold(i, JACK, false); }
                    }

                    let ticked = false;
                    if (clockConnected) {
                        const c = clk[s];
                        if (!clkHigh && c > CLOCK_ON) {
                            clkHigh = true;
                            if (lastEdge >= 0) {
                                const gap = n - lastEdge;
                                if (gap > sr * 0.02 && gap < sr * 2) step = gap;
                            }
                            lastEdge = n;
                            ticked = true;
                        } else if (clkHigh && c < CLOCK_OFF) clkHigh = false;
                    } else if (++sinceTick >= step) {
                        sinceTick = 0;
                        ticked = true;
                    }
                    if (ticked) {
                        // The gate effect chops in time with the bar, which
                        // starts every sixteen clocks.
                        if (ticks++ % 16 === 0) origin = n;
                        const cv = Number.isFinite(chaosCv[s]) ? chaosCv[s] : 0;
                        tick(clamp(knobChaos + cv / VOLTS, 0, 1));
                        clockLed = 1;
                    }

                    const il = Number.isFinite(inL[s]) ? inL[s] / VOLTS : 0;
                    const ir = Number.isFinite(R[s]) ? R[s] / VOLTS : 0;
                    const w = n % N;
                    bufL[w] = il;
                    bufR[w] = ir;
                    let ol = il;
                    let or = ir;

                    switch (cur) {
                        case STUTTER: {
                            // The first pass is live; after that the slice it just played, again.
                            const sl = Math.max(24, v[STUTTER] * step);
                            const kk = n - a0;
                            if (kk >= sl) {
                                const jj = kk - Math.floor(kk / sl) * sl;
                                if (jj < 1) jump = true;
                                read(a0 + jj); ol = xl; or = xr;
                            }
                            break;
                        }
                        case RATCHET: {
                            // The same slice, cut shorter every time round, until it is a buzz.
                            if (j >= seg) { j = 0; seg = Math.max(sr / 380, seg * v[RATCHET]); jump = true; }
                            read(a0 + j); ol = xl; or = xr; j++;
                            break;
                        }
                        case REVERSE: {
                            let back = k * v[REVERSE];
                            if (back > N * 0.7) { a0 = n; k = 0; back = 0; jump = true; }
                            read(a0 - back); ol = xl; or = xr; k++;
                            break;
                        }
                        case TAPE: {
                            const rate = 1 - k / Math.max(64, v[TAPE] * step);
                            if (rate > 0) {
                                read(p);
                                const g = rate < 0.15 ? rate / 0.15 : 1;
                                ol = xl * g; or = xr * g;
                                p += rate; k++;
                            } else { ol = 0; or = 0; }
                            break;
                        }
                        case SCRAMBLE: {
                            // Every slice is one of the last fifteen, picked blind, sometimes backwards.
                            const sl = Math.max(64, Math.round(v[SCRAMBLE] * step));
                            if (j >= sl) {
                                j = 0;
                                base = n - (1 + Math.floor(rand() * 15)) * sl;
                                rev = rand() < 0.25;
                                jump = true;
                            }
                            read(rev ? base + sl - 1 - j : base + j); ol = xl; or = xr; j++;
                            break;
                        }
                        case FREEZE: {
                            // Two overlapping grains, each lifted from just before the press.
                            const gl = Math.max(64, Math.round((v[FREEZE] / 1000) * sr));
                            ol = 0; or = 0;
                            for (let gi = 0; gi < 2; gi++) {
                                const g = grains[gi];
                                if (g.j < 0) { g.j = Math.floor(gl / 2); g.r = 1; g.s = a0 - gl - 2; }
                                if (g.j >= gl) {
                                    const dice = rand();
                                    g.j = 0;
                                    g.r = dice < 0.14 ? 0.5 : dice < 0.26 ? 2 : 1;
                                    g.s = a0 - gl * g.r - 2 - rand() * sr * 0.09;
                                }
                                const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * g.j) / gl);
                                read(g.s + g.j * g.r);
                                ol += xl * win; or += xr * win;
                                g.j++;
                            }
                            break;
                        }
                        case SKIP: {
                            // A scratched disc: a short loop that stumbles forward now and then.
                            if (j >= len) {
                                j = 0;
                                jump = true;
                                if (--reps <= 0) {
                                    reps = 1 + Math.floor(rand() * 5);
                                    len = Math.max(32, (v[SKIP] / 1000) * sr * (0.6 + rand() * 0.8));
                                    a0 = Math.min(n - len, a0 + len * (1 + rand() * 3));
                                }
                            }
                            read(a0 + j); ol = xl; or = xr; j++;
                            break;
                        }
                        case SLOW: {
                            let at = a0 + k * v[SLOW];
                            if (n - at > N * 0.7) { a0 = n; k = 0; at = n; jump = true; }
                            read(at); ol = xl; or = xr; k++;
                            break;
                        }
                    }

                    // Declick: a jump in the read head leaves a step in the
                    // signal, and this is that step, faded out quickly.
                    if (jump) { jump = false; dL = pL - ol; dR = pR - or; dg = 1; }
                    if (dg > 0) { ol += dL * dg; or += dR * dg; dg -= 1 / DECLICK; }
                    pL = ol; pR = or;

                    // Comb: always running, so its ring dies away after the pad
                    // is let go instead of being cut. Fed only while it is down.
                    {
                        const on = mask[COMB] !== 0;
                        const d = Math.min(4000, Math.max(8, Math.round(sr / (v[COMB] || 110))));
                        const at = (ci - d) & 4095;
                        clL += 0.55 * (cbL[at] - clL);
                        clR += 0.55 * (cbR[at] - clR);
                        let fl = clL * 0.9;
                        let fr = clR * 0.9;
                        if (fl < 1e-12 && fl > -1e-12) fl = 0;
                        if (fr < 1e-12 && fr > -1e-12) fr = 0;
                        cbL[ci] = (on ? ol * 0.3 : 0) + fl;
                        cbR[ci] = (on ? or * 0.3 : 0) + fr;
                        ci = (ci + 1) & 4095;
                        if (on) { ol = ol * 0.5 + fl * 0.6; or = or * 0.5 + fr * 0.6; }
                        else { ol += fl * 0.6; or += fr * 0.6; }
                    }

                    if (mask[RING]) {
                        ph += (2 * Math.PI * v[RING]) / sr;
                        if (ph > 2 * Math.PI) ph -= 2 * Math.PI;
                        ol *= Math.sin(ph);
                        or *= Math.cos(ph);
                    }

                    if (mask[CRUSH]) {
                        const a = v[CRUSH];
                        const holdFor = 1 + Math.floor(a * a * 44 * (sr / 44100));
                        if (++hc >= holdFor) {
                            const levels = Math.pow(2, 12 - 9.5 * a);
                            hc = 0;
                            hL = Math.round(ol * levels) / levels;
                            hR = Math.round(or * levels) / levels;
                        }
                        ol = hL; or = hR;
                    }

                    if (mask[GATE]) {
                        const period = Math.max(64, v[GATE] * step);
                        let gp = (n - origin) / period;
                        gp -= Math.floor(gp);
                        gate += ((gp < 0.5 ? 1 : 0) - gate) * 0.03;
                        ol *= gate; or *= gate;
                    }

                    // Soft clip: straight through when quiet, rounded off above
                    // that, reaching exactly ±1 (±5 V) at its knee.
                    ol = ol > 1.5 ? 1 : ol < -1.5 ? -1 : ol - (4 / 27) * ol * ol * ol;
                    or = or > 1.5 ? 1 : or < -1.5 ? -1 : or - (4 / 27) * or * or * or;
                    outL[s] = ol * VOLTS;
                    outR[s] = or * VOLTS;
                    n++;
                }

                for (let i = 0; i < COUNT; i++) this.leds[LED[i]] = mask[i] ? 1 : 0;
                this.leds.clock = clamp(clockLed, 0, 1);
            },

            onInputConnected(port) {
                if (port === 'inR') rightConnected = true;
                if (port === 'clk') { clockConnected = true; lastEdge = -1; clkHigh = false; }
            },

            onInputDisconnected(port) {
                if (port === 'inR') rightConnected = false;
                if (port === 'clk') { clockConnected = false; sinceTick = 0; }
                const i = GATE_IN.indexOf(port);
                if (i >= 0 && gateHigh[i]) { gateHigh[i] = 0; hold(i, JACK, false); }
            },

            reset() {
                resetState();
                inL.fill(0); inR.fill(0); clk.fill(0); chaosCv.fill(0);
                for (const g of gates) g.fill(0);
                outL.fill(0); outR.fill(0);
                for (const name in this.leds) this.leds[name] = 0;
            }
        };
    },

    ui: {
        leds: ['clock', ...LED],
        knobs: [
            { id: 'tempo', label: 'Tempo', param: 'tempo', min: 40, max: 240, step: 1, default: 120 },
            { id: 'chaos', label: 'Chaos', param: 'chaos', min: 0, max: 1, default: 0 },
            ...FX.map((f, i) => ({ id: AMT[i], label: f.label, param: AMT[i], min: 0, max: 1, default: f.amt, small: true }))
        ],
        actions: FX.map(f => ({ id: f.id, label: f.label, param: f.id, mode: 'momentary', default: 0 })),
        inputs: [
            { id: 'inL', label: 'In L', port: 'inL', signal: 'audio', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'inR', label: 'In R', port: 'inR', signal: 'audio', voltage: { min: -5, max: 5, normal: 0 } },
            { id: 'clk', label: 'Clk', port: 'clk', signal: 'trigger', voltage: { min: 0, max: 10, normal: 0 } },
            { id: 'chaosCv', label: 'Chaos', port: 'chaosCv', signal: 'cv', voltage: { min: -5, max: 5, normal: 0 } },
            ...FX.map((f, i) => ({ id: GATE_IN[i], label: f.label, port: GATE_IN[i], signal: 'gate', voltage: { min: 0, max: 10, normal: 0 } }))
        ],
        outputs: [
            { id: 'outL', label: 'Out L', port: 'outL', signal: 'audio', voltage: { min: -5, max: 5 } },
            { id: 'outR', label: 'Out R', port: 'outR', signal: 'audio', voltage: { min: -5, max: 5 } }
        ],
        socketLayout: {
            columns: [
                { label: 'Time', columns: 4, ports: GATE_IN.slice(0, TIME_FX) },
                { label: 'Colour', columns: 2, ports: GATE_IN.slice(TIME_FX) },
                { label: 'I/O', columns: 2, ports: ['inL', 'inR', 'clk', 'chaosCv', 'outL', 'outR'] }
            ]
        }
    }
};
