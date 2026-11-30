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
        ['tune', 'Tune', 0.45],
        ['body', 'Body', 0.5],
        ['snappy', 'Snappy', 0.54],
        ['wireDecay', 'Wire D', 0.4],
        ['tone', 'Tone', 0.5],
        ['drive', 'Drive', 0.27],
    ],
    [
        ['trig', 'Head'],
        ['rimTrig', 'Rim'],
        ['vel', 'Vel'],
        ['tuneCV', 'V/Oct'],
        ['snappyCV', 'Snap'],
        ['wireDecayCV', 'Wire D'],
    ],
    [['out', 'Out']],
);

export default {
    id: 'snare-pro',
    name: 'SNARE PRO',
    hp: 6,
    category: 'voice',
    color: 'module-color-six',
    ui,
    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        const controls = drumControls(ui, sampleRate, bufferSize);
        const { params, inputs, outputs, leds, values } = controls;
        const wires = drumBandpass(sampleRate),
            output = drumOutput(sampleRate),
            rng = createPcg32(922);
        const pitchRate = releaseRate(0.041, sampleRate),
            stickRate = releaseRate(0.008, sampleRate);
        const rimRates = [releaseRate(0.115, sampleRate), releaseRate(0.061, sampleRate)],
            joinRate = releaseRate(0.002, sampleRate);
        let phase = 0,
            upperPhase = 0,
            stickPhase = 0,
            rimLowPhase = 0,
            rimHighPhase = 0;
        let shell = 0,
            overtone = 0,
            pitchEnvelope = 0,
            stick = 0,
            wire = 0,
            rimLevelA = 0,
            rimLevelB = 0;
        let headVelocity = 0,
            rimVelocity = 0,
            lastTrig = 0,
            lastRim = 0;
        let previousHead = 0,
            previousRim = 0,
            headJoin = 0,
            rimJoin = 0;
        return {
            params,
            inputs,
            outputs,
            leds,
            process() {
                controls.begin();
                let resting = shell === 0 && overtone === 0 && stick === 0 && wire === 0 &&
                    rimLevelA === 0 && rimLevelB === 0 && previousHead === 0 && previousRim === 0 &&
                    headJoin === 0 && rimJoin === 0 && wires.silent && output.silent;
                let peak = 0;
                for (let i = 0; i < bufferSize; i++) {
                    controls.tick();
                    const gate = finite(inputs.trig[i]),
                        rimGate = finite(inputs.rimTrig[i]);
                    const headHit = gate >= 1 && lastTrig < 1,
                        rimHit = rimGate >= 1 && lastRim < 1;
                    lastTrig = gate;
                    lastRim = rimGate;
                    if (headHit) {
                        resting = false;
                        headVelocity = clamp(finite(inputs.vel[i]) / 10);
                        phase = upperPhase = stickPhase = 0;
                        shell = overtone = pitchEnvelope = stick = wire = headVelocity > 0 ? 1 : 0;
                    }
                    if (rimHit) {
                        resting = false;
                        rimVelocity = clamp(finite(inputs.vel[i]) / 10);
                        rimLowPhase = rimHighPhase = 0;
                        rimLevelA = rimLevelB = rimVelocity > 0 ? 1 : 0;
                    }
                    if (resting) {
                        outputs.out[i] = 0;
                        continue;
                    }
                    const tune = 112 * 3 ** values.tune * 2 ** clamp(finite(inputs.tuneCV[i]), -5, 5);
                    const hz = Math.min(
                        0.42 * sampleRate,
                        tune * (1 + (0.14 + 0.24 * headVelocity) * pitchEnvelope),
                    );
                    const snappy = clamp(values.snappy + finite(inputs.snappyCV[i]) / 5);
                    const wireDecay = clamp(values.wireDecay + finite(inputs.wireDecayCV[i]) / 5);
                    const noise = wire > 0 ? rng.nextUint32() / 2147483648 - 1 : 0;
                    wires.tune((1800 + 2700 * values.tone) * (0.78 + 0.3 * headVelocity), 1.3);
                    const band = wires.process(noise);
                    const head =
                        (0.32 + 0.53 * values.body) * shell * Math.sin(2 * Math.PI * phase) +
                        (0.17 + 0.15 * headVelocity) * overtone * Math.sin(2 * Math.PI * upperPhase) +
                        (0.1 + 0.28 * headVelocity) * stick * Math.sin(2 * Math.PI * stickPhase);
                    const wireSignal =
                        wire * snappy * (2.3 * band + (0.055 + 0.26 * headVelocity) * wires.high);
                    let headSignal = headVelocity * (head + wireSignal);
                    let rimSignal =
                        rimVelocity *
                        (0.7 * rimLevelA * Math.sin(2 * Math.PI * rimLowPhase) +
                            (0.22 + 0.28 * rimVelocity) * rimLevelB * Math.sin(2 * Math.PI * rimHighPhase));
                    if (headHit) headJoin = previousHead === 0 ? 0 : previousHead - headSignal;
                    if (rimHit) rimJoin = previousRim === 0 ? 0 : previousRim - rimSignal;
                    headSignal += headJoin;
                    rimSignal += rimJoin;
                    previousHead = headSignal;
                    previousRim = rimSignal;
                    headJoin = clean(headJoin * joinRate);
                    rimJoin = clean(rimJoin * joinRate);
                    const volts = output.process(headSignal + rimSignal, values.drive);
                    outputs.out[i] = volts;
                    peak = Math.max(peak, Math.abs(volts));
                    phase = (phase + hz / sampleRate) % 1;
                    upperPhase = (upperPhase + Math.min(0.43 * sampleRate, 1.55 * hz) / sampleRate) % 1;
                    stickPhase = (stickPhase + (1700 + 2000 * values.tone) / sampleRate) % 1;
                    rimLowPhase = (rimLowPhase + Math.min(0.4 * sampleRate, 3.6 * tune) / sampleRate) % 1;
                    rimHighPhase = (rimHighPhase + Math.min(0.43 * sampleRate, 6.17 * tune) / sampleRate) % 1;
                    const bodyTime = 0.085 * 8 ** values.body;
                    shell = envelope(shell, releaseRate(bodyTime, sampleRate));
                    overtone = envelope(overtone, releaseRate(0.6 * bodyTime, sampleRate));
                    wire = envelope(wire, releaseRate(0.075 * 14 ** wireDecay, sampleRate));
                    pitchEnvelope = envelope(pitchEnvelope, pitchRate);
                    stick = envelope(stick, stickRate);
                    rimLevelA = envelope(rimLevelA, rimRates[0]);
                    rimLevelB = envelope(rimLevelB, rimRates[1]);
                }
                controls.meter(peak);
            },
            reset() {
                controls.reset();
                wires.reset();
                output.reset();
                rng.reseed(922);
                phase = upperPhase = stickPhase = 0;
                rimLowPhase = rimHighPhase = 0;
                shell = overtone = pitchEnvelope = stick = wire = 0;
                rimLevelA = rimLevelB = 0;
                headVelocity = rimVelocity = lastTrig = lastRim = 0;
                previousHead = previousRim = headJoin = rimJoin = 0;
            },
        };
    },
};
