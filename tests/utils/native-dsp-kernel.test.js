// @vitest-environment node
import {afterEach, expect, it, vi} from 'vitest';
import {createHash} from 'node:crypto';
import {sourceDigest} from '../../wasm/dsp-kernels/build.mjs';
import {kernelBytes, sourceHash, programHash} from '../../src/js/utils/native-dsp-bytes.js';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it('ships a complete kernel built from the checked-in Rust sources', () => {
    expect(sourceHash).toBe(sourceDigest());
    const bytes = kernelBytes();
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(programHash);
    expect(WebAssembly.Module.imports(new WebAssembly.Module(bytes))).toEqual([]);
});

it('keeps a JavaScript execution path when WebAssembly is unavailable', async () => {
    vi.stubGlobal('WebAssembly', undefined);
    const {createNativeDspKernel} = await import('../../src/js/utils/native-dsp-kernel.js');
    expect(createNativeDspKernel()).toBeNull();
});

it('falls back when the host can compile a program but cannot instantiate it', async () => {
    const Module = WebAssembly.Module;
    vi.stubGlobal('WebAssembly', { Module, Instance: class {
        constructor() { throw new Error('Instantiation restricted'); }
    } });
    const {createNativeDspKernel} = await import('../../src/js/utils/native-dsp-kernel.js');
    expect(createNativeDspKernel()).toBeNull();
});

it('still produces a Studio echo when the host policy rejects compilation', async () => {
    vi.stubGlobal('WebAssembly', { Module: class {
        constructor() { throw new Error('Compilation restricted'); }
    } });
    const {default: tape} = await import('../../src/js/modules/tape/index.js');
    const dsp = tape.createDSP({ sampleRate: 8000, bufferSize: 1024 });
    Object.assign(dsp.params, { recordMode: 1, headMode: 0, time: 0, crinkle: 0,
        age: 0, wow: 0, feedback: 0, mix: 1, hiss: 0 });
    dsp.inputs.audio[0] = 4;
    dsp.process();
    expect(dsp.outputs.out.every(Number.isFinite)).toBe(true);
    expect(Math.max(...dsp.outputs.out.subarray(400))).toBeGreaterThan(1);
});
