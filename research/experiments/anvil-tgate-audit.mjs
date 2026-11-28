// Run under Node 22. Timings exclude stimulus generation and voltage accounting.
import assert from 'node:assert/strict';
import anvil from '../../src/js/modules/anvil/index.js';
import tgate from '../../src/js/modules/tgate/index.js';

function stress(module, rate) {
    const n = 128,
        d = module.createDSP({ sampleRate: rate, bufferSize: n }),
        air = d.inputs;
    const isDrum = module === anvil;
    if (!isDrum) d.onInputConnected('key');
    let sum = 0,
        peak = 0,
        energy = 0,
        tail = 0,
        tailSamples = 0,
        subnormals = 0;
    const times = [];
    for (let at = 0; at < 60 * rate; at += n) {
        const sec = Math.floor(at / rate),
            high = sec % 2,
            hot = sec < 50;
        if (isDrum)
            Object.assign(d.params, {
                pitch: high,
                morph: (sec % 3) * 0.5,
                mode: sec % 3,
                harm: high,
                fold: high,
                noise: high,
                attack: 1 - high,
                decay: high
            });
        else
            Object.assign(d.params, {
                threshold: high ? -60 : -4,
                release: high ? 10 : 500,
                punch: high,
                range: high ? 0 : -60,
                hold: high ? 1 : 120
            });
        for (let i = 0; i < n; i++) {
            const frame = at + i,
                pos = frame / rate;
            const tone = 4.9 * Math.sin(2 * Math.PI * pos * 1379),
                trig = frame % Math.round(rate * 0.107) < 32 ? 10 : 0;
            if (isDrum) {
                air.trig[i] = hot ? trig : 0;
                air.vel[i] = high ? 10 : 4;
                air.vOct[i] = tone;
                air.foldCV[i] = tone;
                air.harmCV[i] = -tone;
                air.morphCV[i] = tone;
                air.decayCV[i] = -tone;
            } else {
                air.in[i] = hot ? Math.max(-10, Math.min(10, 4 + 1.8 * tone)) : 0;
                air.key[i] = hot ? (high ? trig : tone) : 0;
            }
            if (hot && frame % rate === 21) {
                if (isDrum) air.vOct[i] = NaN;
                else air.in[i] = Infinity;
            }
        }
        const a = performance.now();
        d.process();
        const elapsed = (performance.now() - a) * 1000;
        if (at > rate && hot) times.push(elapsed);
        for (const v of d.outputs.out) {
            assert.ok(Number.isFinite(v) && Math.abs(v) <= 5);
            if (v !== 0 && Math.abs(v) < 1.17549435e-38) subnormals++;
            sum += v;
            energy += v * v;
            peak = Math.max(peak, Math.abs(v));
            if (at > 59 * rate) {
                tail += v;
                tailSamples++;
            }
        }
    }
    times.sort((a, b) => a - b);
    assert.equal(subnormals, 0);
    assert.ok(peak > 0.1 && Math.abs(tail / tailSamples) < 0.002);
    return {
        module: module.id,
        rate,
        peak,
        rms: Math.sqrt(energy / (60 * rate)),
        mean: sum / (60 * rate),
        settledDc: tail / tailSamples,
        subnormals,
        p99us: times[Math.floor(times.length * 0.99)]
    };
}
for (const rate of [44100, 48000, 96000])
    for (const module of [anvil, tgate]) console.log(JSON.stringify(stress(module, rate)));
