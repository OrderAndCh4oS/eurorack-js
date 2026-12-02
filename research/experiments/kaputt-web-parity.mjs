// KAPUTT web-engine parity. Runs the Kaputt web instrument's AudioWorklet
// processor (worklet.js from nader.io/projects/kaputt/, 2026-12-01) under a
// minimal AudioWorklet shim beside the rack module, feeds both the same stereo
// input and the same presses, and reports the largest difference in the ±1
// domain. The internal 120 BPM clock first ticks on frame 5999, so the web
// bar origin is set there.
//
//   node research/experiments/kaputt-web-parity.mjs path/to/kaputt/worklet.js
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const webPath = process.argv[2];
const modPath = new URL('../../src/js/modules/kaputt/index.js', import.meta.url).pathname;
if (!webPath) throw new Error('Pass the path to the Kaputt web worklet.js');
const SR = 48000, B = 128;
const { default: kaputt } = await import(pathToFileURL(modPath).href);

function makeWeb() {
  let Proc;
  const shim = {
    sampleRate: SR, currentFrame: 0,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {}, onmessage: null }; } },
    registerProcessor: (name, cls) => { Proc = cls; }
  };
  const src = readFileSync(webPath, 'utf8');
  // Globals the worklet reads: sampleRate, currentFrame (live getter), AudioWorkletProcessor, registerProcessor.
  const g = new Proxy(shim, { has: () => true, get: (t, k) => (k in t ? t[k] : globalThis[k]) });
  new Function('scope', `with (scope) { ${src} }`)(g);
  const p = new Proc();
  return { p, shim };
}

const zone = (list, a) => list[Math.min(list.length - 1, Math.floor(a * list.length))];
const sweep = (lo, hi, a) => lo * Math.pow(hi / lo, a);
const COMB_HZ = []; for (let o = 0; o < 4; o++) for (const s of [0, 3, 5, 7, 10]) COMB_HZ.push(55 * Math.pow(2, (o * 12 + s) / 12));
const VAL = [a => zone([2, 1, 0.5, 0.25, 0.125], a), a => 0.92 - 0.42 * a, a => zone([0.5, 1, 2], a), a => zone([16, 8, 4, 2, 1], a),
  a => zone([2, 1, 0.5, 0.25], a), a => sweep(260, 14, a), a => sweep(140, 10, a), a => zone([0.75, 0.5, 0.25], a),
  a => zone(COMB_HZ, a), a => sweep(30, 4000, a), a => a, a => zone([4, 2, 1, 0.5], a)];
const IDS = ['stutter', 'ratchet', 'reverse', 'tape', 'scramble', 'freeze', 'skip', 'slow', 'comb', 'ring', 'crush', 'gate'];
const AMT = IDS.map(i => 'amt' + i[0].toUpperCase() + i.slice(1));

// script: list of [block, effectIndex, on]
function compare(script, amount, blocks) {
  const { p, shim } = makeWeb();
  const dsp = kaputt.createDSP({ sampleRate: SR, bufferSize: B });
  AMT.forEach(a => { dsp.params[a] = amount; });
  p.message({ k: 'tempo', step: SR * 15 / 120, origin: 5999 });
  for (let i = 0; i < 12; i++) p.message({ k: 'v', i, v: VAL[i](amount) });
  const wl = new Float32Array(B), wr = new Float32Array(B), ol = new Float32Array(B), or = new Float32Array(B);
  let max = 0, over = 0, t = 0, peak = 0;
  for (let b = 0; b < blocks; b++) {
    for (const [at, i, on] of script) if (at === b) {
      p.message({ k: 'fx', i, on, src: 0, v: VAL[i](amount) });
      dsp.params[IDS[i]] = on ? 1 : 0;
    }
    for (let s = 0; s < B; s++, t++) {
      const x = Math.fround(0.8 * Math.sin(2 * Math.PI * 233 * t / SR) * (0.3 + 0.7 * ((((t / 5000) | 0) * 7) % 5) / 4) + 0.1 * Math.sin(t * 0.37));
      wl[s] = x; wr[s] = Math.fround(x * 0.7);
      dsp.inputs.inL[s] = x * 5; dsp.inputs.inR[s] = Math.fround(x * 0.7) * 5;
    }
    if (b === 0) dsp.onInputConnected('inR');
    shim.currentFrame = b * B;
    p.process([[wl, wr]], [[ol, or]]);
    dsp.process();
    for (let s = 0; s < B; s++) {
      for (const [w, m] of [[ol[s], dsp.outputs.outL[s] / 5], [or[s], dsp.outputs.outR[s] / 5]]) {
        const d = Math.abs(w - m); if (d > max) max = d; if (d > 1e-6) over++; peak = Math.max(peak, Math.abs(w));
      }
    }
  }
  return { max, over, peak: +peak.toFixed(3) };
}

const results = [];
for (const amount of [0, 0.5, 1]) {
  for (let i = 0; i < 12; i++) {
    const r = compare([[400, i, true], [1150, i, false]], amount, 1400);
    results.push({ fx: IDS[i], amount, ...r });
  }
  // Overlapping holds: colours on a time effect, last-pressed-wins and fallback.
  const r = compare([[300, 0, true], [500, 4, true], [600, 9, true], [700, 10, true], [800, 4, false], [900, 5, true],
    [1000, 8, true], [1100, 11, true], [1200, 5, false], [1250, 0, false], [1260, 8, false], [1300, 6, true]], amount, 1600);
  results.push({ fx: 'overlap', amount, ...r });
}
console.table(results.map(r => ({ ...r, max: r.max.toExponential(2) })));
const worst = results.reduce((m, r) => Math.max(m, r.max), 0);
console.log('worst max abs difference (±1 domain):', worst.toExponential(3), ' samples over 1e-6:', results.reduce((s, r) => s + r.over, 0));
