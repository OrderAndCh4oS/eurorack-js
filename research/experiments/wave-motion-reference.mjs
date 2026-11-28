// Compare Studio WAVE to the same controls in seconds at 4× and 8×.
// Residual includes legal mip brightness/phase changes as well as alias products.
import wave from '../../src/js/modules/wavetable/index.js';
import { STUDIO_SYNC_DELAY } from '../../src/js/modules/wavetable/sync-kernel.js';
import { createRealFft } from '../../src/js/utils/fft.js';

const rate = 48000, size = 8192, lead = 16384;
const syncBin = 173, syncHz = syncBin * rate / size;
const db = ratio => 20 * Math.log10(Math.max(1e-12, ratio));
function render(factor, scenario) {
    const sampleRate = rate * factor, bufferSize = 128 * factor;
    const dsp = wave.createDSP({ sampleRate, bufferSize });
    const data = new Float32Array((lead + size + 128) * factor);
    const hz = scenario === 'sync' ? 2300 : scenario === 'glide' ? 128 : 440;
    Object.assign(dsp.params, { collection: 1, bank: 4, coarse: Math.log(hz / 10) / Math.log(1000), fmAmt: 1, position: 0.5, scanAmt: 1, level: 0.7 });
    for (let start = 0; start < data.length; start += bufferSize) {
        for (let i = 0; i < bufferSize; i++) {
            const time = (start + i) / sampleRate;
            if (scenario === 'sync') dsp.inputs.sync[i] = 5 * Math.sin(2 * Math.PI * syncHz * time);
            if (scenario === 'scan') dsp.inputs.position[i] = 4.5 * Math.sin(2 * Math.PI * 733 * time);
            if (scenario === 'fm') dsp.inputs.fm[i] = 2 * Math.sin(2 * Math.PI * 871 * time);
            if (scenario === 'glide') dsp.inputs.vOct[i] = -1 + 6 * time;
        }
        dsp.process();
        data.set(dsp.outputs.out, start);
    }
    return data;
}

function decimate(data, factor) {
    const radius = 32 * factor, kernel = [];
    let dc = 0;
    for (let j = -radius; j <= radius; j++) {
        const u = j / factor, angle = Math.PI * j / radius;
        const win = 0.42 + 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
        const h = win * (u === 0 ? 0.94 : Math.sin(0.94 * Math.PI * u) / (Math.PI * u));
        kernel.push(h); dc += h;
    }
    const output = new Float32Array(size);
    for (let i = 0; i < size; i++) {
        // Align the Studio reset kernel at each render's sample rate.
        const center = (lead + i - STUDIO_SYNC_DELAY) * factor + STUDIO_SYNC_DELAY;
        let sum = 0;
        for (let j = -radius; j <= radius; j++) sum += data[center + j] * kernel[j + radius];
        output[i] = sum / dc;
    }
    return output;
}

function residual(a, reference) {
    let dot = 0, energy = 0, refEnergy = 0;
    for (let i = 0; i < size; i++) { dot += a[i] * reference[i]; energy += a[i] ** 2; refEnergy += reference[i] ** 2; }
    const gain = dot / energy;
    let error = 0;
    for (let i = 0; i < size; i++) error += (a[i] * gain - reference[i]) ** 2;
    return { residualDb: db(Math.sqrt(error / refEnergy)).toFixed(2), matchedGainDb: db(gain).toFixed(2) };
}

for (const scenario of ['glide', 'scan', 'fm', 'sync']) {
    const native = render(1, scenario).slice(lead, lead + size);
    const ref4 = decimate(render(4, scenario), 4);
    const ref8 = decimate(render(8, scenario), 8);
    console.log(scenario, 'native/8x', residual(native, ref8), '4x/8x', residual(ref4, ref8));
    if (scenario === 'sync') {
        for (const [label, data] of [['native', native], ['reference8', ref8]]) {
            const bins = new Float32Array(size / 2);
            createRealFft({ size, floorDb: -150 }).analyzeCircular(data, 0, bins);
            let peak = -Infinity, spur = -Infinity;
            for (let k = 4; k < bins.length; k++) {
                if (Math.abs(k - Math.round(k / syncBin) * syncBin) <= 3) peak = Math.max(peak, bins[k]);
                else spur = Math.max(spur, bins[k]);
            }
            console.log(label, 'strongest non-sync-harmonic spur dBc', (spur - peak).toFixed(2));
        }
    }
}

for (const frequency of [93.75, 750, 6000]) {
    const values = [];
    for (let bank = 0; bank < 5; bank++) {
        let previous, minCorrelation = 1, maxGainStep = 0;
        for (let frame = 0; frame < 16; frame++) {
            const dsp = wave.createDSP({ sampleRate: rate, bufferSize: 4096 });
            Object.assign(dsp.params, { collection: 1, bank, coarse: Math.log(frequency / 10) / Math.log(1000), position: frame / 15, level: 0.7 });
            dsp.process(); dsp.process();
            const current = dsp.outputs.out;
            if (previous) {
                let dot = 0, p2 = 0, c2 = 0;
                for (let i = 0; i < current.length; i++) { dot += current[i] * previous[i]; p2 += previous[i] ** 2; c2 += current[i] ** 2; }
                minCorrelation = Math.min(minCorrelation, dot / Math.sqrt(p2 * c2));
                maxGainStep = Math.max(maxGainStep, Math.abs(db(Math.sqrt(c2 / p2))));
            }
            previous = current.slice();
        }
        values.push([+minCorrelation.toFixed(3), +maxGainStep.toFixed(3)]);
    }
    console.log('Adjacent-frame correlation minimum and maximum RMS dB step at Hz', frequency, values);
}
