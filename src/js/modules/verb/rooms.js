// Four mutually coupled delay lines with an energy-preserving Householder
// reflection. Each loop's gain gives a 60 dB decay in the selected RT60.
import { createLinearCircularReader } from '../../utils/interpolation.js';
import { clamp } from '../../utils/math.js';
import { softLimitVoltage } from '../../utils/voltage.js';

const TAP_MS = [[3.1, 5.7, 8.9, 12.7, 16.9, 22.1], [3.9, 6.3, 9.7, 11.9, 18.1, 23.3]];
const TAP_GAIN = [0.33, 0.24, -0.19, 0.16, -0.12, 0.09];
const quiet = x => Math.abs(x) < 1e-24 ? 0 : x;

export function addRoomModes(hall, sampleRate, rightConnected) {
    const pole = hz => 1 - Math.exp(-2 * Math.PI * hz / sampleRate);
    const slew = 1 - Math.exp(-1 / (0.008 * sampleRate));
    const dcPole = pole(10);
    const g = Math.tan(Math.PI * Math.min(8000, sampleRate * 0.42) / sampleRate);
    const a1 = 1 / (1 + g * (g + Math.SQRT2)), a2 = g * a1, a3 = g * a2;
    const modeStep = 1 / Math.max(1, sampleRate * 0.012);
    const lines = [13.3, 16.7, 19.9, 23.9].map(ms => ({
        ring: new Float32Array(Math.max(1, Math.round(sampleRate * ms / 1000))),
        pos: 0, low: 0, bandMemory: 0, lowMemory: 0, gain: 0, targetGain: 0
    }));
    const channels = TAP_MS.map(delays => {
        const ring = new Float32Array(Math.ceil(sampleRate * 0.086) + 2);
        return {
            ring, read: createLinearCircularReader(ring),
            offsets: delays.map(ms => Math.round(sampleRate * ms / 1000)),
            low: 0, dc: 0, dark1: 0, dark2: 0, early: 0
        };
    });
    let pos = 0, wetRoom = 0, dirt = 0, delay = 0, highpass = 0, damping = 0, mix = 0;
    let motion = 0, phase = 0, fresh = true, roomFresh = true, hallActive = true;
    const phaseStep = 2 * Math.PI * 0.37 / sampleRate;
    const renderHall = hall.process, clearHall = hall.reset;

    function clearRoom() {
        pos = phase = 0;
        for (const c of channels) {
            c.ring.fill(0);
            c.low = c.dc = c.dark1 = c.dark2 = c.early = 0;
        }
        for (const line of lines) {
            line.ring.fill(0);
            line.pos = line.low = line.bandMemory = line.lowMemory = 0;
        }
        roomFresh = true;
    }

    hall.params.mode = 0;
    hall.process = function () {
        const p = this.params;
        const mode = Math.round(clamp(p.mode, 0, 2));
        const targetRoom = Number(mode > 0), targetDirt = Number(mode === 2);
        if (fresh) {
            wetRoom = targetRoom;
            fresh = false;
        }
        if (mode === 0 || wetRoom < 1) {
            renderHall.call(this);
            hallActive = true;
        } else if (hallActive) {
            clearHall.call(this);
            hallActive = false;
        }
        if (!mode && !wetRoom) {
            if (!roomFresh) clearRoom();
            return;
        }
        // The 3–23 ms early cluster contributes to the measured decay at short settings.
        const rt60 = 0.10 + 0.45 * clamp(p.time);
        const targetDelay = clamp(p.preDelay, 0, 60) * sampleRate / 1000;
        const targetHP = pole(clamp(p.lowCut, 20, 400));
        const targetCutoff = Math.min(sampleRate * 0.47, 19000 * Math.pow(0.16, clamp(p.damp)));
        const targetDamp = Math.tan(Math.PI * targetCutoff / sampleRate);
        const targetMix = clamp(p.mix);
        const targetMotion = clamp(p.modDepth) * sampleRate * 0.00028;
        for (const line of lines) {
            line.targetGain = Math.pow(0.001, line.ring.length / (sampleRate * rt60));
            if (roomFresh) line.gain = line.targetGain;
        }
        if (roomFresh) {
            highpass = targetHP;
            damping = targetDamp;
            delay = targetDelay;
            motion = targetMotion;
            mix = clamp(p.mix);
            dirt = targetDirt;
            roomFresh = false;
        }
        const {audioL, audioR, mixCV} = this.inputs;
        const {outL, outR} = this.outputs;
        const hasRight = rightConnected();
        let peak = 0;
        for (let i = 0; i < outL.length; i++) {
            const l = Number.isFinite(audioL[i]) ? audioL[i] : 0;
            const r = hasRight ? (Number.isFinite(audioR[i]) ? audioR[i] : 0) : l;
            highpass += slew * (targetHP - highpass);
            damping += slew * (targetDamp - damping);
            delay += slew * (targetDelay - delay);
            motion += slew * (targetMotion - motion);
            mix += slew * (targetMix - mix);
            if (Math.abs(targetMix - mix) < 1e-9) mix = targetMix;
            wetRoom += clamp(targetRoom - wetRoom, -modeStep, modeStep);
            dirt += clamp(targetDirt - dirt, -modeStep, modeStep);
            const balance = clamp(mix + (Number.isFinite(mixCV[i]) ? mixCV[i] / 10 : 0));
            const drift = motion > 1e-5 ? motion * Math.sin(phase) : 0;
            phase += phaseStep;
            if (phase >= 2 * Math.PI) phase -= 2 * Math.PI;
            for (let side = 0; side < 2; side++) {
                const c = channels[side], input = side ? r : l;
                c.low = quiet(c.low + highpass * (input - c.low));
                c.ring[pos] = quiet(input - c.low);
                let reflections = 0;
                for (let t = 0; t < c.offsets.length; t++) {
                    const tap = pos - delay - c.offsets[t] + (t > 2 ? drift : 0);
                    reflections += c.read(tap) * TAP_GAIN[t];
                }
                c.early = reflections;
            }
            pos = (pos + 1) % channels[0].ring.length;
            let sum = 0;
            // A Butterworth loop filter is flatter in the midband. Repeated
            // one-pole losses had shortened a 550 ms room to 420 ms at 1 kHz.
            const dampA1 = 1 / (1 + damping * (damping + Math.SQRT2));
            const dampA2 = damping * dampA1, dampA3 = damping * dampA2;
            for (const line of lines) {
                const diff = line.ring[line.pos] - line.lowMemory;
                const band = dampA1 * line.bandMemory + dampA2 * diff;
                line.low = quiet(line.lowMemory + dampA2 * line.bandMemory + dampA3 * diff);
                line.bandMemory = quiet(2 * band - line.bandMemory);
                line.lowMemory = quiet(2 * line.low - line.lowMemory);
                line.gain += slew * (line.targetGain - line.gain);
                sum += line.low;
            }
            const left = channels[0].early, right = channels[1].early;
            const lateL = (lines[0].low + lines[1].low - lines[2].low - lines[3].low) * 0.45;
            const lateR = (lines[0].low - lines[1].low + lines[2].low - lines[3].low) * 0.45;
            for (let j = 0; j < lines.length; j++) {
                const line = lines[j];
                const send = j & 1 ? right : left;
                line.ring[line.pos] = quiet((j < 2 ? send : -send) * 0.47 + line.gain * (line.low - sum * 0.5));
                line.pos = (line.pos + 1) % line.ring.length;
            }
            const mid = (left + right + lateL + lateR) * 0.5;
            for (let side = 0; side < 2; side++) {
                const c = channels[side];
                const stereo = side ? right + lateR : left + lateL;
                const narrow = mid * 0.83 + stereo * 0.17;
                const diff = narrow - c.dark2;
                const bp = a1 * c.dark1 + a2 * diff;
                const lp = c.dark2 + a2 * c.dark1 + a3 * diff;
                c.dark1 = quiet(2 * bp - c.dark1);
                c.dark2 = quiet(2 * lp - c.dark2);
                const wet = stereo + dirt * (lp - stereo);
                c.dc = quiet(c.dc + dcPole * (wet - c.dc));
                const dry = side ? r : l;
                const room = balance === 0 ? clamp(dry, -5, 5) : softLimitVoltage(dry + balance * (wet - c.dc - dry), 5);
                const out = side ? outR : outL;
                out[i] = wetRoom === 1 ? room : out[i] + wetRoom * (room - out[i]);
                peak = Math.max(peak, Math.abs(out[i]));
            }
        }
        this.leds.active = Math.min(1, peak / 5);
    };
    hall.reset = function () {
        clearHall.call(this);
        clearRoom();
        fresh = hallActive = true;
        wetRoom = 0;
    };
    return hall;
}
