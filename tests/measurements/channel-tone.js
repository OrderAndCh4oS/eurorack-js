export const rate = 48000;
export const rms = (samples) => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
export const db = (ratio) => 20 * Math.log10(ratio);
export function project(samples, hz, sampleRate = rate) {
    let re = 0,
        im = 0;
    for (let i = 0; i < samples.length; i++) {
        const phase = (2 * Math.PI * i * hz) / sampleRate;
        re += samples[i] * Math.cos(phase);
        im += samples[i] * Math.sin(phase);
    }
    return (2 * Math.hypot(re, im)) / samples.length;
}
export function render(module, params, hz = 1000, volts = 2, configure = () => {}) {
    // Capture complete periods so a filter's phase shift cannot bias the RMS.
    let period = rate,
        divisor = hz;
    while (divisor) [period, divisor] = [divisor, period % divisor];
    const frames = rate / period;
    const dsp = module.createDSP({ sampleRate: rate, bufferSize: frames * Math.ceil(960 / frames) });
    Object.assign(dsp.params, params);
    const input = dsp.inputs.inL ?? dsp.inputs.in;
    for (let b = 0; b < 35; b++) {
        for (let i = 0; i < input.length; i++)
            input[i] = volts * Math.sin((2 * Math.PI * hz * (i + b * input.length)) / rate);
        configure(dsp, b);
        dsp.process();
    }
    return dsp.outputs.outL ?? dsp.outputs.out;
}
// A periodic 10 kHz signal sampled at 48 kHz has lines on a 2 kHz grid.
// After ideal low-pass reconstruction only its fundamental and second harmonic survive.
export function foldedSpur(samples) {
    let maximum = 0;
    for (let hz = 2000; hz <= 24000; hz += 2000) {
        if (hz !== 10000 && hz !== 20000) maximum = Math.max(maximum, project(samples, hz));
    }
    return db(maximum / project(samples, 10000));
}
export function stress(module, params, sampleRate = rate, bufferSize = 480) {
    const dsp = module.createDSP({ sampleRate, bufferSize });
    const input = dsp.inputs.in ?? dsp.inputs.inL;
    const output = dsp.outputs.out ?? dsp.outputs.outL;
    const right = dsp.outputs.outR;
    if (right) dsp.onInputConnected('inR');
    Object.assign(dsp.params, params);
    let max = 0,
        sum = 0,
        sumRight = 0,
        rails = 0,
        restored = false;
    for (let start = 0; start < 60 * sampleRate; start += bufferSize) {
        const time = start / sampleRate;
        if (time < 30) {
            dsp.inputs.gainCV?.fill(4 * Math.sin(time * 0.9));
            dsp.inputs.midFreqCV?.fill(3 * Math.cos(time * 3));
            dsp.inputs.driveCV?.fill(4 * Math.sin(time * 0.9));
            dsp.inputs.hiCutCV?.fill(-2 + 2 * Math.cos(time * 3));
            if (right) dsp.params.distType = Math.floor(time / 1.8) % 4;
        } else if (!restored) {
            for (const [id, buffer] of Object.entries(dsp.inputs)) if (id.endsWith('CV')) buffer.fill(0);
            Object.assign(dsp.params, params);
            restored = true;
        }
        for (let i = 0; i < bufferSize; i++) {
            const tone = 5 * Math.sin((2 * Math.PI * 50 * (start + i)) / sampleRate);
            input[i] = tone + (time < 30 ? 0.35 * output[i] : 0);
            if (right) dsp.inputs.inR[i] = -0.96 * tone + (time < 30 ? 0.35 * right[i] : 0);
        }
        dsp.process();
        for (let i = 0; i < bufferSize; i++) {
            max = Math.max(max, Math.abs(output[i]), right ? Math.abs(right[i]) : 0);
            if (start + i >= 59 * sampleRate && start + i < 60 * sampleRate) {
                sum += output[i];
                sumRight += right ? right[i] : 0;
                if (Math.abs(output[i]) >= 4.99999) rails++;
            }
        }
    }
    return {
        max,
        mean: sum / sampleRate,
        meanRight: sumRight / sampleRate,
        railFraction: rails / sampleRate
    };
}

// Only Fourier components below the 48 kHz render's Nyquist are compared.
// Coherent projection is ideal band selection and removes group-delay bias.
export function intermodulation(module, params, factor) {
    const sampleRate = rate * factor,
        length = 960 * factor;
    const dsp = module.createDSP({ sampleRate, bufferSize: length });
    Object.assign(dsp.params, params);
    const input = dsp.inputs.in ?? dsp.inputs.inL;
    for (let i = 0; i < length; i++) {
        input[i] =
            2.5 *
            (Math.sin((2 * Math.PI * i * 7000) / sampleRate) +
                Math.sin((2 * Math.PI * i * 9000) / sampleRate));
    }
    for (let b = 0; b < 8; b++) dsp.process();
    const output = dsp.outputs.out ?? dsp.outputs.outL;
    return [5000, 11000].map((hz) => db(project(output, hz, sampleRate) / project(output, 7000, sampleRate)));
}
