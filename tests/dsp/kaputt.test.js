import { describe, expect, it, vi } from 'vitest';
import kaputt from '../../src/js/modules/kaputt/index.js';
import { cleanupRenderedModule, renderModule, syncParamToModuleUI } from '../../src/js/ui/renderer.js';

const SR = 48000;
const B = 128;
const PADS = ['stutter', 'ratchet', 'reverse', 'tape', 'scramble', 'freeze', 'skip', 'slow', 'comb', 'ring', 'crush', 'gate'];
const cap = s => s[0].toUpperCase() + s.slice(1);
const AMT = PADS.map(p => 'amt' + cap(p));
const GATES = PADS.map(p => 'g' + cap(p));
const LEDS = PADS.map(p => 'led' + cap(p));

/** The web engine's soft clip, in volts. */
const clip = v => {
    const x = v / 5;
    const y = x > 1.5 ? 1 : x < -1.5 ? -1 : x - (4 / 27) * x * x * x;
    return Math.fround(y * 5);
};

/**
 * A 233 Hz tone whose level steps through an irregular sequence every 5000
 * samples. Neither repeats at any slice length KAPUTT uses, so every misreading
 * of the ring is measurable.
 */
function tone(t) {
    const level = 0.3 + 0.7 * ((((t / 5000) | 0) * 7) % 5) / 4;
    return 4 * Math.sin(2 * Math.PI * 233 * t / SR) * level;
}

function make({ sampleRate = SR, bufferSize = B } = {}) {
    const dsp = kaputt.createDSP({ sampleRate, bufferSize });
    let t = 0;
    /** Run blocks of the test tone and return both output channels, concatenated. */
    const run = (blocks, source = tone) => {
        const L = new Float32Array(blocks * bufferSize);
        const R = new Float32Array(blocks * bufferSize);
        for (let b = 0; b < blocks; b++) {
            for (let s = 0; s < bufferSize; s++, t++) {
                const x = source(t);
                dsp.inputs.inL[s] = x;
                dsp.inputs.inR[s] = x;
            }
            dsp.process();
            L.set(dsp.outputs.outL, b * bufferSize);
            R.set(dsp.outputs.outR, b * bufferSize);
        }
        return { L, R };
    };
    return { dsp, run };
}

const meanAbsDiff = (a, b) => {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
};
const maxAbs = a => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('KAPUTT', () => {
    it('declares its metadata and matching UI and DSP defaults', () => {
        expect(kaputt).toMatchObject({ id: 'kaputt', name: 'KAPUTT', hp: 16, category: 'effect' });
        expect(kaputt.color).toMatch(/^module-color-(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$/);
        const dsp = kaputt.createDSP({ sampleRate: SR, bufferSize: B });
        const controls = [...kaputt.ui.knobs, ...kaputt.ui.actions];
        expect(Object.keys(dsp.params).sort()).toEqual(controls.map(c => c.param).sort());
        for (const c of controls) expect(dsp.params[c.param], c.param).toBe(c.default);
        expect(dsp.params).toMatchObject({ tempo: 120, chaos: 0 });
        expect(AMT.map(a => dsp.params[a])).toEqual([0.3, 0.5, 0.5, 0.5, 0.3, 0.4, 0.45, 0.5, 0.4, 0.55, 0.6, 0.4]);
        expect(kaputt.ui.actions.map(a => [a.param, a.mode])).toEqual(PADS.map(p => [p, 'momentary']));
        expect(Object.keys(dsp.inputs).sort()).toEqual(kaputt.ui.inputs.map(i => i.port).sort());
        expect(Object.keys(dsp.inputs).sort()).toEqual(['inL', 'inR', 'clk', 'chaosCv', ...GATES].sort());
        expect(Object.keys(dsp.outputs)).toEqual(['outL', 'outR']);
        expect(Object.keys(dsp.leds).sort()).toEqual([...kaputt.ui.leds].sort());
        expect(kaputt.ui.leds).toEqual(['clock', ...LEDS]);
        const socketPorts = kaputt.ui.socketLayout.columns.flatMap(c => c.ports);
        expect(socketPorts.sort()).toEqual([...kaputt.ui.inputs, ...kaputt.ui.outputs].map(p => p.port).sort());
    });

    it('allocates stable, block-sized buffers with zero normals and fills every sample', () => {
        for (const bufferSize of [128, 512]) {
            const { dsp, run } = make({ bufferSize });
            const ins = { ...dsp.inputs };
            const outs = { ...dsp.outputs };
            for (const buf of [...Object.values(ins), ...Object.values(outs)]) {
                expect(buf).toBeInstanceOf(Float32Array);
                expect(buf.length).toBe(bufferSize);
            }
            for (const buf of Object.values(ins)) expect(buf.every(v => v === 0)).toBe(true);
            dsp.outputs.outL.fill(NaN);
            dsp.outputs.outR.fill(NaN);
            run(20);
            for (const [k, buf] of Object.entries(ins)) expect(dsp.inputs[k], k).toBe(buf);
            for (const [k, buf] of Object.entries(outs)) {
                expect(dsp.outputs[k], k).toBe(buf);
                expect(buf.every(Number.isFinite), k).toBe(true);
            }
        }
    });

    it('passes audio through the soft clip when no pad is held', () => {
        const { dsp, run } = make();
        const { L, R } = run(40);
        let t = 0;
        for (let i = 0; i < L.length; i++, t++) {
            expect(L[i]).toBe(clip(Math.fround(tone(t))));
        }
        expect(R).toEqual(L);
        const quiet = make();
        const q = quiet.run(4, t => 0.05 * Math.sin(t / 7));
        for (let i = 0; i < q.L.length; i++) expect(Math.abs(q.L[i] - 0.05 * Math.sin(i / 7))).toBeLessThan(0.05 * 0.001);
        expect(dsp.leds.clock).toBeGreaterThanOrEqual(0);
    });

    describe.each(PADS.map((pad, i) => [pad, i]))('%s', (pad, i) => {
        const render = amount => {
            const { dsp, run } = make();
            dsp.params[AMT[i]] = amount;
            run(60);
            dsp.params[pad] = 1;
            const wet = run(400);
            const led = dsp.leds[LEDS[i]];
            dsp.params[pad] = 0;
            run(1);
            return { wet, led, after: dsp.leds[LEDS[i]] };
        };
        const dry = make();
        dry.run(60);
        const reference = dry.run(400);

        it('changes the signal at amount 0, default and 1 and lights its LED while held', () => {
            for (const amount of [0, kaputt.ui.knobs.find(k => k.param === AMT[i]).default, 1]) {
                const { wet, led, after } = render(amount);
                expect(meanAbsDiff(wet.L, reference.L), `${pad} @ ${amount}`).toBeGreaterThan(1e-4);
                expect(wet.L.every(Number.isFinite)).toBe(true);
                expect(maxAbs(wet.L)).toBeLessThanOrEqual(5);
                expect(maxAbs(wet.R)).toBeLessThanOrEqual(5);
                expect(led).toBe(1);
                expect(after).toBe(0);
            }
        });

        it('responds to its amount knob', () => {
            expect(meanAbsDiff(render(0).wet.L, render(1).wet.L)).toBeGreaterThan(1e-3);
        });
    });

    it('lets the last pressed time effect sound and falls back when it is released', () => {
        // Press Stutter, then Reverse 100 blocks later. After the 64-sample declick
        // the output must equal a fresh instance where only Reverse was pressed then.
        const a = make();
        const b = make();
        a.run(60); b.run(60);
        a.dsp.params.stutter = 1;
        a.run(100); b.run(100);
        a.dsp.params.reverse = 1;
        b.dsp.params.reverse = 1;
        let x = a.run(50).L;
        let y = b.run(50).L;
        expect(Array.from(x.slice(64))).toEqual(Array.from(y.slice(64)));
        expect(a.dsp.leds.ledStutter).toBe(1);
        expect(a.dsp.leds.ledReverse).toBe(1);

        // Release Reverse: Stutter starts again from this frame.
        const c = make();
        c.run(210);
        a.dsp.params.reverse = 0;
        c.dsp.params.stutter = 1;
        x = a.run(200).L;
        y = c.run(200).L;
        expect(Array.from(x.slice(64))).toEqual(Array.from(y.slice(64)));
        expect(a.dsp.leds.ledReverse).toBe(0);
    });

    it('stacks colour effects on a time effect', () => {
        const ringOnly = make();
        const stacked = make();
        for (const k of [ringOnly, stacked]) { k.run(20); k.dsp.params.ring = 1; }
        stacked.dsp.params.crush = 1;
        stacked.dsp.params.slow = 1;
        const x = ringOnly.run(100).L;
        const y = stacked.run(100).L;
        expect(meanAbsDiff(x, y)).toBeGreaterThan(1e-3);
        expect(['ledRing', 'ledCrush', 'ledSlow'].map(l => stacked.dsp.leds[l])).toEqual([1, 1, 1]);
    });

    it('keeps an effect on while any holder holds it and releases a held gate on unplug', () => {
        const { dsp, run } = make();
        dsp.onInputConnected('gFreeze');
        dsp.params.freeze = 1;
        run(2);
        dsp.inputs.gFreeze.fill(10);
        dsp.process();
        dsp.params.freeze = 0;
        dsp.process();
        expect(dsp.leds.ledFreeze).toBe(1);
        dsp.inputs.gFreeze.fill(0);
        dsp.process();
        expect(dsp.leds.ledFreeze).toBe(0);

        dsp.inputs.gGate.fill(10);
        dsp.onInputConnected('gGate');
        dsp.process();
        expect(dsp.leds.ledGate).toBe(1);
        dsp.inputs.gGate.fill(0); // the graph restores the normal, then notifies
        dsp.onInputDisconnected('gGate');
        dsp.process();
        expect(dsp.leds.ledGate).toBe(0);
    });

    it('fires gates at 1 V, releases them below 0.5 V and acts on the exact sample', () => {
        const { dsp } = make();
        const g = dsp.inputs.gRing;
        g.fill(0.99); dsp.process();
        expect(dsp.leds.ledRing).toBe(0);
        g.fill(1); dsp.process();
        expect(dsp.leds.ledRing).toBe(1);
        g.fill(0.6); dsp.process();
        expect(dsp.leds.ledRing).toBe(1);
        g.fill(0.49); dsp.process();
        expect(dsp.leds.ledRing).toBe(0);

        // Edge in the middle of a block: Ring multiplies from that sample on.
        const fresh = make();
        fresh.dsp.inputs.inL.fill(2);
        fresh.dsp.inputs.gRing.fill(0);
        fresh.dsp.inputs.gRing.fill(5, 64);
        fresh.dsp.process();
        const out = fresh.dsp.outputs.outL;
        for (let s = 0; s < 64; s++) expect(out[s]).toBe(clip(2));
        for (let s = 64; s < B; s++) expect(Math.abs(out[s])).toBeLessThan(clip(2));
    });

    /** Count rising transitions of the Gate effect on a DC input, which follow the step length. */
    function gateEdges(dsp, samples, clockEvery = 0) {
        let edges = 0;
        let high = true;
        let t = 0;
        for (let b = 0; b < samples / B; b++) {
            dsp.inputs.inL.fill(2);
            for (let s = 0; s < B; s++, t++) dsp.inputs.clk[s] = clockEvery && t % clockEvery < 48 ? 10 : 0;
            dsp.process();
            for (const v of dsp.outputs.outL) {
                if (!high && v > 1) { edges++; high = true; } else if (high && v < 0.5) high = false;
            }
        }
        return edges;
    }

    it('runs the internal sixteenth clock from Tempo', () => {
        for (const [tempo, expected] of [[120, 8], [240, 16], [40, 2.67]]) {
            const { dsp } = make();
            dsp.params.tempo = tempo;
            dsp.params.gate = 1;
            dsp.params.amtGate = 0.5; // one sixteenth per chop
            const edges = gateEdges(dsp, SR);
            expect(Math.abs(edges - expected), `${tempo} BPM`).toBeLessThanOrEqual(1);
        }
    });

    it('measures the step from CLK above 2.5 V and ignores implausible intervals', () => {
        const { dsp } = make();
        dsp.onInputConnected('clk');
        dsp.inputs.clk.fill(0); dsp.process();
        dsp.inputs.clk.fill(2.5); dsp.process();
        expect(dsp.leds.clock).toBe(0);
        dsp.inputs.clk.fill(0); dsp.process();
        dsp.inputs.clk.fill(2.6); dsp.process();
        expect(dsp.leds.clock).toBe(1);
        for (let i = 0; i < 40; i++) { dsp.inputs.clk.fill(0); dsp.process(); }
        expect(dsp.leds.clock).toBeLessThan(0.1);

        // 3000-sample clock = 240 BPM sixteenths: Gate at one step chops sixteen times a second.
        const clocked = make();
        clocked.dsp.onInputConnected('clk');
        clocked.dsp.params.gate = 1;
        clocked.dsp.params.amtGate = 0.5;
        gateEdges(clocked.dsp, SR / 4, 3000); // the second edge sets the step
        expect(Math.abs(gateEdges(clocked.dsp, SR, 3000) - 16)).toBeLessThanOrEqual(1);
        // Pulses 10 ms apart still tick, but their interval is rejected: with the
        // clock then silent, Gate keeps chopping at the 3000-sample step.
        gateEdges(clocked.dsp, SR / 2, 480);
        expect(Math.abs(gateEdges(clocked.dsp, SR) - 16)).toBeLessThanOrEqual(1);
        // Unplugging returns to the Tempo knob (120 BPM).
        clocked.dsp.onInputDisconnected('clk');
        expect(Math.abs(gateEdges(clocked.dsp, SR) - 8)).toBeLessThanOrEqual(1);
    });

    function chaosRun(setup, blocks = 1500) {
        const { dsp, run } = make();
        setup(dsp);
        let lit = 0;
        const L = [];
        for (let i = 0; i < blocks / 10; i++) {
            L.push(...run(10).L);
            if (LEDS.some(l => dsp.leds[l])) lit++;
        }
        return { lit: lit / (blocks / 10), L: Float32Array.from(L), dsp, run };
    }

    it('never fires chaos at 0 and fires it often at 1', () => {
        expect(chaosRun(() => {}).lit).toBe(0);
        const busy = chaosRun(dsp => { dsp.params.chaos = 1; });
        expect(busy.lit).toBeGreaterThan(0.4);
        expect(busy.L.every(Number.isFinite)).toBe(true);
        expect(maxAbs(busy.L)).toBeLessThanOrEqual(5);
    });

    it('adds Chaos CV at volts / 5 to the knob', () => {
        const knob = chaosRun(dsp => { dsp.params.chaos = 1; });
        const cv = chaosRun(dsp => { dsp.inputs.chaosCv.fill(5); });
        expect(Array.from(cv.L)).toEqual(Array.from(knob.L));
        expect(chaosRun(dsp => { dsp.params.chaos = 1; dsp.inputs.chaosCv.fill(-5); }).lit).toBe(0);
        const half = chaosRun(dsp => { dsp.params.chaos = 0.25; dsp.inputs.chaosCv.fill(1.25); });
        const halfKnob = chaosRun(dsp => { dsp.params.chaos = 0.5; });
        expect(Array.from(half.L)).toEqual(Array.from(halfKnob.L));
    });

    it('produces sample-identical Chaos output across 128- and 512-sample blocks', () => {
        const total = 188 * 512; // ~2 s at 48 kHz, exact multiple of both 128 and 512
        const render = bufferSize => {
            const { dsp, run } = make({ bufferSize });
            dsp.params.chaos = 1;
            return run(total / bufferSize).L;
        };
        expect(Array.from(render(128))).toEqual(Array.from(render(512)));
    });

    it('switches immediately between Chaos and knob amounts on a mid-block gate edge', () => {
        // Find the first sixteenth where Chaos picks an effect and assert a
        // mid-block gate on that pad overrides chaosV on the exact sample.
        const probe = make({ bufferSize: 512 });
        probe.dsp.params.chaos = 1;
        let hitBlock = -1, hitPad = -1;
        for (let b = 0; b < 80; b++) {
            probe.run(1);
            hitPad = LEDS.findIndex(l => probe.dsp.leds[l] > 0);
            if (hitPad >= 0) { hitBlock = b; break; }
        }
        expect(hitPad).toBeGreaterThanOrEqual(0);

        const runWithGate = (bufferSize) => {
            const { dsp } = make({ bufferSize });
            dsp.params.chaos = 1;
            dsp.params[AMT[hitPad]] = 1;
            const gateSample = hitBlock * 512 + 400;
            const total = (hitBlock + 2) * 512;
            const out = new Float32Array(total);
            for (let off = 0; off < total; off += bufferSize) {
                for (let s = 0; s < bufferSize; s++) {
                    const t = off + s;
                    const x = tone(t);
                    dsp.inputs.inL[s] = x;
                    dsp.inputs.inR[s] = x;
                    dsp.inputs[GATES[hitPad]][s] = t >= gateSample ? 10 : 0;
                }
                dsp.process();
                out.set(dsp.outputs.outL, off);
            }
            return out;
        };
        expect(Array.from(runWithGate(128))).toEqual(Array.from(runWithGate(512)));
    });

    it('follows the left input on the right until In R is patched', () => {
        const { dsp } = make();
        dsp.inputs.inL.fill(3);
        dsp.process();
        expect(dsp.outputs.outR).toEqual(dsp.outputs.outL);
        dsp.onInputConnected('inR');
        dsp.inputs.inR.fill(0);
        dsp.process();
        expect(dsp.outputs.outR.every(v => v === 0)).toBe(true);
        dsp.onInputDisconnected('inR');
        dsp.process();
        expect(dsp.outputs.outR).toEqual(dsp.outputs.outL);
    });

    it('lets the comb ring out after its pad is released', () => {
        const { dsp, run } = make();
        dsp.params.comb = 1;
        run(40, t => (t % 2400 < 4 ? 4 : 0));
        dsp.params.comb = 0;
        const tail = run(10, () => 0).L;
        expect(maxAbs(tail.slice(0, 256))).toBeGreaterThan(0.01);
        const late = run(400, () => 0).L;
        expect(maxAbs(late.slice(-B))).toBeLessThan(1e-6);
        expect(dsp.leds.ledComb).toBe(0);
    });

    it('stays within ±5 V and finite under stacked extremes and hostile input', () => {
        const hostile = t => (t % 997 === 0 ? NaN : t % 1499 === 0 ? Infinity : (t >> 6) % 2 ? 10 : -10);
        for (const amount of [0, 1]) {
            for (let time = 0; time < 8; time++) {
                const { dsp, run } = make();
                AMT.forEach(a => { dsp.params[a] = amount; });
                for (const c of ['comb', 'ring', 'crush', 'gate']) dsp.params[c] = 1;
                run(30, hostile);
                dsp.params[PADS[time]] = 1;
                const { L, R } = run(200, hostile);
                expect(L.every(Number.isFinite) && R.every(Number.isFinite), `${PADS[time]} @ ${amount}`).toBe(true);
                expect(Math.max(maxAbs(L), maxAbs(R))).toBeLessThanOrEqual(5);
                for (const v of Object.values(dsp.leds)) {
                    expect(v).toBeGreaterThanOrEqual(0);
                    expect(v).toBeLessThanOrEqual(1);
                }
            }
        }
    });

    it('resets every output, LED, holder and the chaos sequence', () => {
        const first = chaosRun(dsp => { dsp.params.chaos = 0.8; dsp.params.stutter = 1; });
        const { dsp } = first;
        dsp.reset();
        expect(dsp.outputs.outL.every(v => v === 0)).toBe(true);
        expect(dsp.outputs.outR.every(v => v === 0)).toBe(true);
        expect(Object.values(dsp.leds).every(v => v === 0)).toBe(true);
        for (const buf of Object.values(dsp.inputs)) expect(buf.every(v => v === 0)).toBe(true);

        // The pad is still down in params, so it presses again on the next block,
        // exactly as on a fresh instance; chaos repeats its sequence.
        let t = 0;
        const again = [];
        for (let b = 0; b < 1500; b++) {
            for (let s = 0; s < B; s++, t++) { dsp.inputs.inL[s] = tone(t); dsp.inputs.inR[s] = tone(t); }
            dsp.process();
            again.push(...dsp.outputs.outL);
        }
        expect(Array.from(again)).toEqual(Array.from(first.L));
    });

    it('processes at 44.1 and 96 kHz with all effects in turn', () => {
        for (const sampleRate of [44100, 96000]) {
            const { dsp, run } = make({ sampleRate });
            dsp.params.chaos = 0.6;
            for (const pad of PADS) {
                dsp.params[pad] = 1;
                const { L } = run(50);
                dsp.params[pad] = 0;
                expect(L.every(Number.isFinite)).toBe(true);
                expect(maxAbs(L)).toBeLessThanOrEqual(5);
            }
        }
    });

    it('syncs pad fills and readouts on param updates without an idle animation loop', () => {
        const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
        const dsp = kaputt.createDSP({ sampleRate: SR, bufferSize: B });
        const changes = [];
        const panel = renderModule(kaputt, 'kp1', {
            dsp,
            onParamChange: (id, param, value) => changes.push([id, param, value])
        });
        document.body.appendChild(panel);
        try {
            expect(rafSpy).not.toHaveBeenCalled();

            const freezePad = panel.querySelectorAll('.kp-pad')[5];
            const fill = freezePad.querySelector('.kp-fill');
            const readout = freezePad.querySelector('.kp-amt');
            expect(readout.textContent).toBe('81 ms');
            expect(parseFloat(fill.style.width)).toBe(40);

            // External sync (patch load / MIDI / WebMCP)
            syncParamToModuleUI(panel, 'kp1', 'amtFreeze', 1);
            expect(readout.textContent).toBe('14 ms');
            expect(parseFloat(fill.style.width)).toBe(100);

            // Keyboard gesture on the knob updates readout and forwards onParamChange
            const knob = freezePad.querySelector('.knob');
            knob.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
            expect(readout.textContent).toBe('260 ms');
            expect(parseFloat(fill.style.width)).toBe(0);
            expect(changes).toContainEqual(['kp1', 'amtFreeze', 0]);
        } finally {
            cleanupRenderedModule(panel);
            panel.remove();
            rafSpy.mockRestore();
        }
    });
});
