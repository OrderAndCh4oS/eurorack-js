/**
 * Capacitor Slew – RC low-pass filter for CV smoothing
 *
 * Simulates capacitor charging/discharging in real analog circuits.
 * Creates a one-pole IIR filter with configurable time constant.
 *
 * @param {Object} options
 * @param {number} options.sampleRate - Sample rate in Hz (default: 44100)
 * @param {number} options.timeMs - Rise/fall time constant in milliseconds (default: 5)
 * @returns {Object} Slew processor with process(), processBuffer(), and reset() methods
 */
export function createSlew({ sampleRate = 44100, timeMs = 5 } = {}) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
        throw new RangeError('Slew sampleRate must be a positive finite number');
    }
    const coefficientFor = ms => {
        if (!Number.isFinite(ms)) throw new TypeError('Slew timeMs must be finite');
        return 1 - Math.exp(-1000 / (sampleRate * Math.max(0.1, ms)));
    };
    let state = 0;
    let coeff = coefficientFor(timeMs);

    return {
        /**
         * Update slew rate at runtime
         */
        set timeMs(ms) {
            coeff = coefficientFor(ms);
        },

        /**
         * Process a single sample
         * @param {number} input - Input value
         * @returns {number} Smoothed output value
         */
        process(input) {
            if (!Number.isFinite(input)) return state;
            state += coeff * (input - state);
            if (Math.abs(state) < 1e-15 && Math.abs(input) < 1e-15) state = 0;
            return state;
        },

        /**
         * Process an entire buffer
         * @param {Float32Array} inputBuf - Input buffer
         * @param {Float32Array} outputBuf - Output buffer (modified in place)
         */
        processBuffer(inputBuf, outputBuf) {
            for (let i = 0; i < inputBuf.length; i++) {
                const sample = inputBuf[i];
                if (Number.isFinite(sample)) {
                    state += coeff * (sample - state);
                    if (Math.abs(state) < 1e-15 && Math.abs(sample) < 1e-15) state = 0;
                }
                outputBuf[i] = state;
            }
        },

        /**
         * Reset the slew state
         * @param {number} value - Value to reset to (default: 0)
         */
        reset(value = 0) {
            state = Number.isFinite(value) ? value : 0;
        }
    };
}

/** One-pole panel automation. Static settings and first-block recalls are exact. */
export function createControlSmoother(sampleRate, names, timeMs = 8) {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
        throw new RangeError('Control smoother sampleRate must be a positive finite number');
    }
    if (!Number.isFinite(timeMs) || timeMs <= 0) {
        throw new RangeError('Control smoother timeMs must be a positive finite number');
    }
    const coefficient = 1 - Math.exp(-1000 / (timeMs * sampleRate));
    const values = Object.create(null);
    const targets = Object.create(null);
    const moving = Array(names.length);
    let count = 0, first = true;
    return {
        values,
        prepare(params) {
            count = 0;
            for (const name of names) {
                const raw = params[name];
                const fallback = Number.isFinite(values[name]) ? values[name] : 0;
                const target = Number.isFinite(raw) ? raw : fallback;
                targets[name] = target;
                if (first) values[name] = target;
                else if (target !== values[name]) moving[count++] = name;
            }
            first = false;
        },
        advance() {
            for (let i = count - 1; i >= 0; i--) {
                const key = moving[i];
                const delta = targets[key] - values[key];
                if (Math.abs(delta) < 1e-9) {
                    values[key] = targets[key];
                    moving[i] = moving[--count];
                } else values[key] += coefficient * delta;
            }
        },
        reset() { first = true; count = 0; }
    };
}
