// 49-tap Blackman-windowed halfband FIR. Even-index taps are zero except
// at the center. Symmetry halves the multiply count in each odd branch.
export const OVERSAMPLE_LATENCY = 24;
const halfTaps = new Float64Array(12);
let sum = 0;
for (let k = 0; k < 12; k++) {
    const i = 2 * k + 1;
    const offset = i - 24;
    const angle = 2 * Math.PI * i / 48;
    const window = 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
    halfTaps[k] = window * Math.sin(Math.PI * offset / 2) / (Math.PI * offset);
    sum += halfTaps[k];
}
for (let k = 0; k < 12; k++) halfTaps[k] *= 0.25 / sum;

function oddBranch(buffer, cursor) {
    let output = 0;
    for (let k = 0; k < 12; k++) {
        output += halfTaps[k] * (buffer[(cursor - k) & 31] + buffer[(cursor - 23 + k) & 31]);
    }
    return output;
}

class Oversampler2x {
    #input = new Float64Array(32);
    #evenHistory = new Float64Array(32);
    #oddHistory = new Float64Array(32);
    #writeUp = 0;
    #writeDown = 0;
    odd = 0;

    up(sample) {
        const i = this.#writeUp;
        this.#input[i] = sample;
        this.odd = 2 * oddBranch(this.#input, i);
        this.#writeUp = (i + 1) & 31;
        return this.#input[(i - 12) & 31];
    }

    down(even, odd) {
        const i = this.#writeDown;
        this.#evenHistory[i] = even;
        const value = 0.5 * this.#evenHistory[(i - 12) & 31] + oddBranch(this.#oddHistory, i - 1);
        this.#oddHistory[i] = odd;
        this.#writeDown = (i + 1) & 31;
        return value;
    }

    copyFrom(source) {
        this.#input.set(source.#input);
        this.#evenHistory.set(source.#evenHistory);
        this.#oddHistory.set(source.#oddHistory);
        this.#writeUp = source.#writeUp;
        this.#writeDown = source.#writeDown;
        this.odd = source.odd;
    }

    reset() {
        this.#input.fill(0);
        this.#evenHistory.fill(0);
        this.#oddHistory.fill(0);
        this.#writeUp = this.#writeDown = this.odd = 0;
    }
}

export function createOversampler2x() {
    return new Oversampler2x();
}
