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

const burstSeconds = [0.008, 0.013, 0.016];
const ui = drumPanel(
    [
        ['tone', 'Tone', 0.5],
        ['spread', 'Spread', 0.4],
        ['decay', 'Decay', 0.42],
        ['res', 'Res', 0.38],
        ['drive', 'Drive', 0.28],
    ],
    [
        ['trig', 'Trig'],
        ['vel', 'Vel'],
        ['toneCV', 'Tone'],
        ['decayCV', 'Dcy'],
    ],
    [
        ['outL', 'L'],
        ['outR', 'R'],
    ],
    ['909', '808', 'Slap'],
    2,
);

export default {
    id: 'clap',
    name: 'CLAP',
    hp: 4,
    category: 'voice',
    color: 'module-color-six',
    ui,
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const controls = drumControls(ui, sampleRate, bufferSize);
        const { params, inputs, outputs, leds, values } = controls;
        const center = drumBandpass(sampleRate),
            side = drumBandpass(sampleRate);
        const left = drumOutput(sampleRate, 4.65),
            right = drumOutput(sampleRate, 4.65);
        const centerNoise = createPcg32(808),
            sideNoise = createPcg32(1561);
        const attack = 1 - Math.exp(-1 / (0.0003 * sampleRate));
        let gateBefore = 0,
            velocity = 0,
            hitMode = 0,
            burstsRemaining = 0,
            samplesUntilBurst = 0,
            spacing = 1;
        let burst = 0,
            attackEnvelope = 0,
            tail = 0,
            sideTail = 0,
            burstRate = 1,
            velocityGain = 0;
        const gainStep = 1 - Math.exp(-1 / (0.0005 * sampleRate));
        return {
            params,
            inputs,
            outputs,
            leds,
            process() {
                controls.begin();
                let resting = burstsRemaining === 0 && burst === 0 && attackEnvelope === 0 &&
                    tail === 0 && sideTail === 0 && center.silent && side.silent && left.silent && right.silent;
                const mode = clamp(Math.round(finite(params.mode)), 0, 2);
                let peak = 0;
                for (let i = 0; i < bufferSize; i++) {
                    controls.tick();
                    const gate = finite(inputs.trig[i]);
                    if (gate >= 1 && gateBefore < 1) {
                        resting = false;
                        velocity = clamp(finite(inputs.vel[i]) / 10);
                        hitMode = mode;
                        burstsRemaining = velocity > 0 ? (mode === 2 ? 4 : 3) : 0;
                        spacing = Math.max(1, Math.round((0.005 + 0.023 * values.spread) * sampleRate));
                        samplesUntilBurst = 0;
                        burstRate = releaseRate(burstSeconds[mode], sampleRate);
                        burst = tail = sideTail = 0;
                    }
                    gateBefore = gate;
                    velocityGain = clean(velocityGain + gainStep * (velocity - velocityGain));
                    if (resting) {
                        outputs.outL[i] = outputs.outR[i] = 0;
                        continue;
                    }
                    if (burstsRemaining && samplesUntilBurst === 0) {
                        burst = 1;
                        burstsRemaining--;
                        samplesUntilBurst = spacing;
                        if (burstsRemaining === 0) {
                            tail = 1;
                            sideTail = 1;
                        }
                    }
                    if (samplesUntilBurst > 0) samplesUntilBurst--;
                    const tone = clamp(values.tone + finite(inputs.toneCV[i]) / 5);
                    const decay = clamp(values.decay + finite(inputs.decayCV[i]) / 5);
                    const frequency = 800 * (2500 / 800) ** tone;
                    const accent = 0.76 + 0.4 * velocity;
                    const modeTone = hitMode === 1 ? 0.86 : 1;
                    center.tune(frequency * accent * modeTone, 0.65 + 3.4 * values.res);
                    side.tune(frequency * accent * 0.87, 0.7 + 2.5 * values.res);
                    attackEnvelope = clean(attackEnvelope + attack * (burst - attackEnvelope));
                    const active = attackEnvelope + tail + sideTail > 0;
                    const noise = active ? centerNoise.nextUint32() / 2147483648 - 1 : 0;
                    const diffuse = active && hitMode === 2 ? sideNoise.nextUint32() / 2147483648 - 1 : 0;
                    const band = center.process(noise);
                    const width = side.process(diffuse);
                    const body =
                        (3.6 * band + center.high * (0.065 + 0.2 * velocity)) *
                        (attackEnvelope + 0.24 * tail);
                    const sides = hitMode === 2 ? width * (0.7 * attackEnvelope + 1.55 * sideTail) : 0;
                    const leftVolts = left.process(velocityGain * (body + sides), values.drive);
                    const rightVolts = right.process(velocityGain * (body - sides), values.drive);
                    outputs.outL[i] = leftVolts;
                    outputs.outR[i] = rightVolts;
                    peak = Math.max(peak, Math.abs(leftVolts), Math.abs(rightVolts));
                    burst = envelope(burst, burstRate);
                    const tailSeconds = (hitMode === 0 ? 0.12 : hitMode === 1 ? 0.18 : 0.25) * 5 ** decay;
                    tail = envelope(tail, releaseRate(tailSeconds, sampleRate));
                    sideTail = envelope(sideTail, releaseRate(tailSeconds * 0.82, sampleRate));
                }
                controls.meter(peak);
            },
            reset() {
                controls.reset();
                center.reset();
                side.reset();
                left.reset();
                right.reset();
                centerNoise.reseed(808);
                sideNoise.reseed(1561);
                gateBefore = velocity = hitMode = 0;
                burstsRemaining = samplesUntilBurst = 0;
                burst = attackEnvelope = tail = sideTail = velocityGain = 0;
            },
        };
    },
};
