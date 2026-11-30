import { clamp } from '../../utils/math.js';
import { createPcg32 } from '../../utils/pcg32.js';
import {
    clean,
    drumBandpass,
    drumControls,
    drumOutput,
    drumPanel,
    envelope,
    finite,
    releaseRate,
} from '../drum-synthesis.js';

const ui = drumPanel(
    [
        ['pitch', 'Pitch', 0.5],
        ['decay', 'Decay', 0.43],
        ['sweepAmt', 'Sweep', 0.52],
        ['sweepDecay', 'Sweep D', 0.37],
        ['click', 'Click', 0.45],
        ['scoop', 'Scoop', 0.35],
        ['drive', 'Drive', 0.32],
    ],
    [
        ['trig', 'Trig'],
        ['vel', 'Vel'],
        ['vOct', 'V/Oct'],
        ['decayCV', 'Dcy'],
        ['driveCV', 'Drv'],
    ],
    [['out', 'Out']],
);

export default {
    id: 'bd9',
    name: 'BD9',
    hp: 6,
    category: 'voice',
    color: 'module-color-six',
    ui,
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const controls = drumControls(ui, sampleRate, bufferSize);
        const { params, inputs, outputs, leds, values } = controls;
        const random = createPcg32(909),
            scoop = drumBandpass(sampleRate),
            output = drumOutput(sampleRate);
        scoop.tune(350, 0.85);
        const clickRate = releaseRate(0.012, sampleRate),
            joinRate = releaseRate(0.0025, sampleRate);
        const noiseRate = 1 - Math.exp((-2 * Math.PI * 1800) / sampleRate);
        let phase = 0,
            amplitude = 0,
            beaterPitch = 0,
            bodyPitch = 0,
            click = 0,
            velocity = 0,
            lastTrig = 0;
        let previousSample = 0,
            retriggerTail = 0,
            lowNoise = 0;
        return {
            params,
            inputs,
            outputs,
            leds,
            process() {
                controls.begin();
                let resting = amplitude === 0 && click === 0 && retriggerTail === 0 &&
                    previousSample === 0 && scoop.silent && output.silent;
                let peak = 0;
                for (let i = 0; i < bufferSize; i++) {
                    controls.tick();
                    const gate = finite(inputs.trig[i]),
                        hit = gate >= 1 && lastTrig < 1;
                    lastTrig = gate;
                    if (hit) {
                        resting = false;
                        velocity = clamp(finite(inputs.vel[i]) / 10);
                        phase = 0;
                        amplitude = beaterPitch = bodyPitch = click = velocity > 0 ? 1 : 0;
                    }
                    if (resting) {
                        outputs.out[i] = 0;
                        continue;
                    }
                    const decay = clamp(values.decay + finite(inputs.decayCV[i]) / 5);
                    const drive = clamp(values.drive + finite(inputs.driveCV[i]) / 5);
                    const base = 25 * 4.8 ** values.pitch * 2 ** clamp(finite(inputs.vOct[i]), -5, 5);
                    const freq = Math.min(
                        0.42 * sampleRate,
                        base *
                            (1 +
                                values.sweepAmt *
                                    (0.5 + 0.8 * velocity) *
                                    (3.5 * beaterPitch + 1.3 * bodyPitch)),
                    );
                    const angle = 2 * Math.PI * phase;
                    const sine = Math.sin(angle);
                    // Odd partials through the fifth approximate a rounded triangle.
                    const third = clamp((0.45 * sampleRate - 3 * freq) / (0.05 * sampleRate));
                    const fifth = clamp((0.45 * sampleRate - 5 * freq) / (0.05 * sampleRate));
                    const triangle =
                        0.81 *
                        (sine - (third * Math.sin(3 * angle)) / 9 + (fifth * Math.sin(5 * angle)) / 25);
                    let source = velocity * amplitude * (0.72 * sine + 0.28 * triangle);
                    if (click > 0) {
                        const noise = random.nextUint32() / 2147483648 - 1;
                        lowNoise += noiseRate * (noise - lowNoise);
                        const impulse = hit ? 1 : 0;
                        source +=
                            velocity *
                            click *
                            values.click *
                            (0.12 + 0.9 * velocity) *
                            (0.86 * (noise - lowNoise) + 0.7 * impulse);
                    }
                    // Retain a fresh hit's impulse; bridge the running waveform on a retrigger.
                    if (hit) retriggerTail = previousSample === 0 ? 0 : previousSample - source;
                    source += retriggerTail;
                    previousSample = source;
                    retriggerTail = clean(retriggerTail * joinRate);
                    const lowMid = scoop.process(source);
                    const shaped = source + (10 ** ((-9 * values.scoop) / 20) - 1) * lowMid;
                    const volts = output.process(shaped, drive);
                    outputs.out[i] = volts;
                    peak = Math.max(peak, Math.abs(volts));
                    phase += freq / sampleRate;
                    phase -= Math.floor(phase);
                    amplitude = envelope(amplitude, releaseRate(0.1 * 22 ** decay, sampleRate));
                    beaterPitch = envelope(
                        beaterPitch,
                        releaseRate(0.005 + 0.035 * values.sweepDecay, sampleRate),
                    );
                    bodyPitch = envelope(
                        bodyPitch,
                        releaseRate(0.025 + 0.26 * values.sweepDecay, sampleRate),
                    );
                    click = envelope(click, clickRate);
                }
                controls.meter(peak);
            },
            reset() {
                controls.reset();
                random.reseed(909);
                scoop.reset();
                output.reset();
                phase = amplitude = beaterPitch = bodyPitch = 0;
                click = velocity = lastTrig = 0;
                previousSample = retriggerTail = lowNoise = 0;
            },
        };
    },
};
