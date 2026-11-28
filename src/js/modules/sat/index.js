import { clamp } from '../../utils/math.js';
import { createOversampler2x, OVERSAMPLE_LATENCY } from '../../utils/oversampling.js';
import { createSlew } from '../../utils/slew.js';

const LATENCY = OVERSAMPLE_LATENCY * 1.5;
const DEFAULTS = { drive: 0.35, bias: 0, tone: 0, mix: 1, output: 0, mode: 0 };
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

// Reference gain is the RMS of one period at 2 V peak. A small table avoids
// redetecting loudness on transients, which would change drum dynamics.
const GAIN_STEPS = 128;
const nominalGain = new Float64Array(GAIN_STEPS + 1);
for (let i = 0; i <= GAIN_STEPS; i++) {
    const slope = 0.35 + 4.65 * i / GAIN_STEPS;
    let power = 0;
    for (let j = 0; j < 64; j++) {
        const sample = Math.tanh(slope * Math.sin(2 * Math.PI * j / 64));
        power += sample * sample;
    }
    nominalGain[i] = Math.sqrt(128 / power);
}

function createChannel(sampleRate) {
    const first = createOversampler2x(), second = createOversampler2x();
    const dry = new Float32Array(LATENCY);
    const coefficient = hz => 1 - Math.exp(-2 * Math.PI * hz / sampleRate);
    const bassCoeff = coefficient(150), tiltCoeff = coefficient(1050);
    const magneticCoeff = 1 - Math.exp(-2 * Math.PI * 1200 / (4 * sampleRate));
    const lossCoeff = coefficient(7200);
    const dcCoeff = coefficient(10);
    let index = 0, bass = 0, magnet = 0, loss = 0, tilt = 0, dc = 0, railBias = 0;

    function shape(input, tape, slope, bias, zero) {
        // Magnetization feeds back a fraction of the previous flux. Two passes
        // through the same input voltage depend on the preceding magnetic state.
        const value = Math.tanh(slope * input + bias + tape * 0.17 * magnet) - zero;
        magnet += magneticCoeff * (value - magnet);
        return value;
    }

    function colorPair(input, tape, slope, bias, zero) {
        const even = second.up(input);
        const shapedEven = shape(even, tape, slope, bias, zero);
        const shapedOdd = shape(second.odd, tape, slope, bias, zero);
        return second.down(shapedEven, shapedOdd);
    }

    return {
        process(input, tape, overdrive, slope, bias, zero, compensation, high, low, mix, output) {
            const delayedDry = dry[index];
            dry[index] = input;
            index = (index + 1) % LATENCY;
            bass += bassCoeff * (input - bass);
            const shapedInput = input + bass * (0.11 * tape - 0.67 * overdrive);
            const even = first.up(shapedInput * 0.5);
            const nonlinearEven = colorPair(even, tape, slope, bias, zero);
            const nonlinearOdd = colorPair(first.odd, tape, slope, bias, zero);
            let wet = compensation * first.down(nonlinearEven, nonlinearOdd);
            loss += lossCoeff * (wet - loss);
            wet += tape * 0.70 * (loss - wet);
            tilt += tiltCoeff * (wet - tilt);
            wet = low * tilt + high * (wet - tilt);
            dc += dcCoeff * (wet - dc);
            const raw = output * ((1 - mix) * delayedDry + mix * (wet - dc));
            const sample = clamp(raw - mix * railBias, -5, 5);
            // Remove the offset introduced by asymmetrically clipping at high trim.
            // At the dry endpoint the audio and the trim keep their exact gain.
            railBias = mix ? clamp(railBias + dcCoeff * mix * (sample - raw), -5, 5) : 0;
            return sample;
        },
        reset() {
            first.reset();
            second.reset();
            dry.fill(0);
            index = bass = magnet = loss = tilt = dc = railBias = 0;
        }
    };
}

export default {
    id: 'sat', name: 'SAT', hp: 6, category: 'effect', color: 'module-color-three',
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const left = createChannel(sampleRate), right = createChannel(sampleRate);
        const inL = new Float32Array(bufferSize), inR = new Float32Array(bufferSize);
        const outL = new Float32Array(bufferSize), outR = new Float32Array(bufferSize);
        const smooth = () => createSlew({ sampleRate, timeMs: 5 });
        const driveSlew = smooth(), biasSlew = smooth(), tapeSlew = smooth(), overdriveSlew = smooth();
        const highSlew = smooth(), lowSlew = smooth(), mixSlew = smooth(), outputSlew = smooth();
        const leds = { peak: 0 };
        let firstBlock = true, rightConnected = false;
        return {
            params: { ...DEFAULTS }, inputs: { inL, inR }, outputs: { outL, outR }, leds,
            onInputConnected(port) { if (port === 'inR') rightConnected = true; },
            onInputDisconnected(port) { if (port === 'inR') rightConnected = false; },
            process() {
                const p = this.params;
                const drive = clamp(finite(p.drive, DEFAULTS.drive));
                const bias = clamp(finite(p.bias), -1, 1);
                const tone = clamp(finite(p.tone), -1, 1);
                const high = 2 ** tone, low = 1 / high;
                const mode = Math.round(clamp(finite(p.mode), 0, 2));
                const tape = Number(mode === 1), overdrive = Number(mode === 2);
                const mix = clamp(finite(p.mix, 1)), gain = 10 ** (clamp(finite(p.output), -12, 6) / 20);
                if (firstBlock) {
                    driveSlew.reset(drive); biasSlew.reset(bias); mixSlew.reset(mix); outputSlew.reset(gain);
                    tapeSlew.reset(tape); overdriveSlew.reset(overdrive); highSlew.reset(high); lowSlew.reset(low);
                    firstBlock = false;
                }
                let peak = 0;
                for (let i = 0; i < bufferSize; i++) {
                    const tapeWeight = tapeSlew.process(tape), odWeight = overdriveSlew.process(overdrive);
                    const amount = driveSlew.process(drive) * (0.72 - 0.16 * tapeWeight + 0.01 * odWeight);
                    const slope = 0.35 + 4.65 * amount;
                    const offset = biasSlew.process(bias) * 0.9;
                    const zero = offset === 0 ? 0 : Math.tanh(offset);
                    const pos = amount * GAIN_STEPS, lower = Math.min(GAIN_STEPS - 1, Math.floor(pos));
                    const gainComp = nominalGain[lower] + (pos - lower) * (nominalGain[lower+1] - nominalGain[lower]);
                    const h = highSlew.process(high), l = lowSlew.process(low);
                    const wet = mixSlew.process(mix), out = outputSlew.process(gain);
                    const inputL = finite(inL[i]), inputR = rightConnected ? finite(inR[i]) : inputL;
                    outL[i] = left.process(inputL, tapeWeight, odWeight, slope, offset, zero, gainComp, h, l, wet, out);
                    outR[i] = right.process(inputR, tapeWeight, odWeight, slope, offset, zero, gainComp, h, l, wet, out);
                    peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
                }
                leds.peak = peak / 5;
            },
            reset() {
                left.reset(); right.reset();
                inL.fill(0); inR.fill(0); outL.fill(0); outR.fill(0);
                leds.peak = 0;
                firstBlock = true;
            }
        };
    },
    ui: {
        leds: ['peak'],
        knobs: [
            { id: 'drive', label: 'Drive', param: 'drive', min: 0, max: 1, default: 0.35, small: true },
            { id: 'bias', label: 'Bias', param: 'bias', min: -1, max: 1, default: 0, small: true },
            { id: 'tone', label: 'Tone', param: 'tone', min: -1, max: 1, default: 0, small: true },
            { id: 'mix', label: 'Mix', param: 'mix', min: 0, max: 1, default: 1, small: true },
            { id: 'output', label: 'Out dB', param: 'output', min: -12, max: 6, default: 0, small: true }
        ],
        switches: [
            { id: 'mode', label: 'Mode', param: 'mode', positions: ['Tube', 'Tape', 'OD'], default: 0 }
        ],
        inputs: [
            { id: 'inL', label: 'In L', port: 'inL', signal: 'audio' },
            { id: 'inR', label: 'In R', port: 'inR', signal: 'audio' }
        ],
        outputs: [
            { id: 'outL', label: 'Out L', port: 'outL', signal: 'audio' },
            { id: 'outR', label: 'Out R', port: 'outR', signal: 'audio' }
        ]
    }
};
