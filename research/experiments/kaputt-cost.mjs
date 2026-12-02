// KAPUTT single-instance DSP cost in Node: warmed 128-frame blocks per scenario
// at 44.1, 48 and 96 kHz. Complements the browser worklet profiler.
//   node research/experiments/kaputt-cost.mjs
import kaputt from '../../src/js/modules/kaputt/index.js';

const B = 128;
const scenarios = {
    dry: {},
    'scramble+comb+crush': { scramble: 1, comb: 1, crush: 1 },
    'freeze+all colours': { freeze: 1, comb: 1, ring: 1, crush: 1, gate: 1 },
    'chaos 1': { chaos: 1 }
};
const pct = (a, q) => a[Math.min(a.length - 1, Math.floor(q * a.length))];
for (const sampleRate of [44100, 48000, 96000]) {
    for (const [name, params] of Object.entries(scenarios)) {
        const dsp = kaputt.createDSP({ sampleRate, bufferSize: B });
        Object.assign(dsp.params, params);
        let t = 0;
        const times = [];
        for (let b = 0; b < 12000; b++) {
            for (let s = 0; s < B; s++, t++) {
                const x = 4 * Math.sin(t * 0.031) * Math.sin(t * 0.0007);
                dsp.inputs.inL[s] = x; dsp.inputs.inR[s] = x;
            }
            const t0 = performance.now();
            dsp.process();
            if (b >= 2000) times.push((performance.now() - t0) * 1000);
        }
        times.sort((a, b) => a - b);
        const budget = (B / sampleRate) * 1e6;
        console.log(`${sampleRate} Hz ${name.padEnd(20)} p50 ${pct(times, 0.5).toFixed(1)} µs  p95 ${pct(times, 0.95).toFixed(1)} µs  p99 ${pct(times, 0.99).toFixed(1)} µs  (block ${budget.toFixed(0)} µs)`);
    }
}
