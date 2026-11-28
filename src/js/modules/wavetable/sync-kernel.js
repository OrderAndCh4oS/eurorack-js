// Integrate a Blackman-windowed sinc once for step corrections (BLEP), then
// a second time for slope corrections (BLAMP). Symmetry halves table storage.
export const STUDIO_SYNC_DELAY = 8;
const PHASES = 64;
const TAPS = 2 * STUDIO_SYNC_DELAY;
const MASK = TAPS - 1;
const END = STUDIO_SYNC_DELAY * PHASES;
const step = new Float64Array(END + 1);
const ramp = new Float64Array(END + 1);
let previousImpulse = 0;
for (let i = END - 1; i >= 0; i--) {
    const t = i / PHASES;
    const angle = Math.PI * i / END;
    const window = .42 + .5 * Math.cos(angle) + .08 * Math.cos(2 * angle);
    const impulse = window * (i === 0 ? .8 : Math.sin(.8 * Math.PI * t) / (Math.PI * t));
    step[i] = step[i + 1] + .5 * (impulse + previousImpulse) / PHASES;
    previousImpulse = impulse;
}
const normalization = .5 / step[0];
for (let i = 0; i < END; i++) step[i] *= normalization;
for (let i = END - 1; i >= 0; i--) {
    ramp[i] = ramp[i + 1] + .5 * (step[i] + step[i + 1]) / PHASES;
}

export function createSyncCorrection() {
    const queue = new Float64Array(TAPS);
    let cursor = 0;
    return {
        addEdge(crossing, jump, slope) {
            for (let j = 0; j < TAPS; j++) {
                const t = j + 1 - crossing - STUDIO_SYNC_DELAY;
                const distance = Math.abs(t) * PHASES;
                const index = Math.min(END - 1, Math.floor(distance));
                const fraction = distance - index;
                const stepWeight = step[index] + fraction * (step[index + 1] - step[index]);
                const rampWeight = ramp[index] + fraction * (ramp[index + 1] - ramp[index]);
                queue[(cursor + j) & MASK] += (t < 0 ? stepWeight : -stepWeight) * jump + rampWeight * slope;
            }
        },
        push(sample) {
            queue[(cursor + STUDIO_SYNC_DELAY) & MASK] += sample;
            const delayed = queue[cursor];
            queue[cursor] = 0;
            cursor = (cursor + 1) & MASK;
            return delayed;
        },
        reset() {
            queue.fill(0);
            cursor = 0;
        }
    };
}
