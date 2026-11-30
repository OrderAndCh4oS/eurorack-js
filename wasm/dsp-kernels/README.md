# Native DSP kernels

TAPE Studio and WARM share a scalar WebAssembly program for their oversampled record and saturation paths. Each effect owns one 64 KiB memory page with private stereo histories. The surrounding JavaScript controls routing, parameter smoothing, and the sample-by-sample feedback loop. The worklet prepares compiled code and coefficient tables before starting playback. Environments that restrict compilation or instantiation use the JavaScript signal path.

With Rust 1.99.1 and its `wasm32-unknown-unknown` target installed, run `node wasm/dsp-kernels/build.mjs` at the repository root. This rebuilds [the embedded program](../../src/js/utils/native-dsp-bytes.js). The usual application build copies that asset. The source and program digests are checked by [the kernel tests](../../tests/utils/native-dsp-kernel.test.js).

The 49-tap halfband coefficients come from [the shared resampler](../../src/js/utils/oversampling.js). Its pair ordering and latency also apply to the native functions. WARM uses host `Math.tanh` between native interpolation and decimation to preserve the released Tube bias cancellation. TAPE’s native tanh uses a grid spaced at 1/64 and the addition formula to evaluate the residual in double precision. Both modules retain their JavaScript implementations as behavioral references.
