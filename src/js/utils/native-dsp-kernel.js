import { kernelBytes } from './native-dsp-bytes.js';
import { copyHalfbandCoefficients } from './oversampling.js';

let program;
let tanhGrid;

function prepareKernel() {
    if (program !== undefined) return program;
    program = null;
    try {
        if (typeof WebAssembly !== 'object') return null;
        program = new WebAssembly.Module(kernelBytes());
        tanhGrid = Float64Array.from({ length: 1281 }, (_, i) => Math.tanh(i / 64));
    } catch {
        // Racks embedded with a restrictive Wasm policy use the JS paths.
        program = null;
    }
    return program;
}

// The worklet loads its modules before audio starts. Prepare code and tables
// here so inserting a first native effect during playback only needs an instance.
if (typeof globalThis.AudioWorkletProcessor === 'function') prepareKernel();

export function createNativeDspKernel() {
    if (!prepareKernel()) return null;
    let exports;
    try {
        exports = new WebAssembly.Instance(program).exports;
    } catch {
        return null;
    }
    const buffer = exports.memory.buffer;
    copyHalfbandCoefficients(new Float64Array(buffer, exports.half_taps_ptr(), 12));
    new Float64Array(buffer, exports.tanh_grid_ptr(), tanhGrid.length).set(tanhGrid);
    return exports;
}
