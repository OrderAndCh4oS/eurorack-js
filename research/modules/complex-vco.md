# Complex Oscillator (complex-vco)

## Research Status

- Queue status: `spec-ready` before implementation.
- Target: feature-faithful Generate 3-inspired oscillator implemented independently in JavaScript.
- Reason to exist: the current `vco` remains a compact subtractive oscillator; this module adds signed through-zero FM, phase modulation, harmonic grouping, balanced AM, and dual sync.

## Sources

### Primary and detailed sources

- [Joranalogue Generate 3 product page](https://joranalogue.com/products/generate-3) (accessed 2026-07-13) specifies a triangle core, 1 V/oct tracking, through-zero linear FM and phase modulation, fundamental/even/odd harmonic groups, balanced AM, reset/flip sync, and LF mode.
- [Generate 3 user manual](https://cdn.shopify.com/s/files/1/1594/2421/files/generate-3-user-manual.pdf) (Joranalogue; accessed 2026-07-13) is the primary panel and electrical reference.
- [Generate 3 Extensive User Guide](https://cdn.shopify.com/s/files/1/1594/2421/files/generate-3-extensive-user-guide.pdf?v=1633508998) (Simon De Rycke/BRiES, 2021; accessed 2026-07-13) documents normalizations, AC filtering below roughly 16 Hz, core octave relationship, output spectra, sync behavior, and practical patches.

### Historical, demo, and DSP context

- [John Chowning, The Synthesis of Complex Audio Spectra by Means of Frequency Modulation](https://ccrma.stanford.edu/sites/default/files/user/jc/fm_synthesis_paper.pdf) provides the canonical FM sideband context.
- [Julius O. Smith, Sinusoidal Modeling](https://ccrma.stanford.edu/~jos/sasp/Sinusoidal_Modeling.html) supports additive harmonic construction and Nyquist-limited partial selection.
- The BRiES guide links several hours of independent patch demonstrations and is used for observed behavior, while electrical facts defer to the manufacturer manual.
- Local references: `research/topics/oscillators.md` and `research/topics/anti-aliasing.md`.

## Panel Contract

### Metadata

- ID/name/category: `complex-vco` / `CPLX VCO` / `source`
- Width/color: 12 HP / `module-color-six`

### Parameters

`coarse` (0-1), `fine` (-12..12 semitones), `range` (Audio/LF), `expFmAmt` (-1..1), `tzFmAmt` (-1..1), `tzFmAc` (off/on), `tzFmBias` (off/on), `phaseAmt` (-1..1), and bipolar `fundLevel`, `evenLevel`, `oddLevel` (-1..1).

### Inputs

| Port | Signal | Behavior |
| --- | --- | --- |
| `vOct` | `cv` | 1 V/oct pitch. |
| `expFm` | `cv` | Exponential pitch modulation through `expFmAmt`. |
| `tzFm` | `cv` | Linear signed FM through `tzFmAmt`; normalized to +5 V when unpatched. |
| `phase` | `cv` | Through-zero phase modulation through `phaseAmt`; normalized 0 V. |
| `reset` | `trigger` | Hard phase reset on >=1 V rising edge. |
| `flip` | `trigger` | Reverses phase direction on >=1 V rising edge. |
| `fundAm`, `evenAm`, `oddAm` | `cv` | Balanced amplitude modulation; normalized to +5 V. |

### Outputs and LEDs

- Audio outputs `core`, `fund`, `even`, `odd`, and `full`, each bounded to +/-5 V.
- `core` is triangle at half the harmonic-generator frequency. `fund` is sine; `even` contains 2,4,6... partials; `odd` contains 3,5,7...; `full` sums the three controlled channels.
- LEDs `positive` and `negative` show current full-output polarity/level.

## Voltage Contract

- Audio and modulation CV accept nominal +/-5 V. Pitch follows 1 V/oct.
- Audio mode targets roughly 10 Hz-20 kHz before modulation; LF mode targets 0.003-30 Hz.
- Through-zero FM may produce negative instantaneous frequency and must run the phase backwards rather than clamp at zero.
- Phase input at full positive amount spans +/-2.5 cycles (900 degrees total range).
- Trigger threshold is the app-standard >=1 V. Outputs use app-standard +/-5 V, not hardware headroom.

## DSP Plan

Use a normalized signed phase accumulator. Base pitch is exponential; exponential FM adds octaves and linear FM adds signed Hz. `flip` multiplies direction by -1. `reset` sets phase to zero. AC mode processes TZFM through a first-order 16 Hz high-pass; bias adds +5 V before the attenuverter.

Generate the triangle core analytically. Generate harmonic outputs with additive sine sums capped below 0.45 * sample rate: fundamental alone, even partials weighted 1/n, and odd partials from 3 upward weighted 1/n. Apply the modulated phase to harmonic outputs only. Unpatched AM inputs use +5 V normalization so their bipolar controls act as direct levels; patched inputs become four-quadrant multipliers. Soft-limit each output to +/-5 V.

## Trade-Offs And Deviations

- This is not a transistor/OTA circuit model. Precision, normalizations, spectra, and modulation workflows are the fidelity targets.
- Additive harmonic limiting is preferred to naive discontinuous saw/square construction because the module is expected to tolerate deep audio-rate modulation.
- The module is monophonic/multiphonic in the spectral sense, not a two-oscillator Buchla-style complex oscillator.
- Existing oscillator utilities and the existing `vco` are not changed.

## Test Targets

- An exhaustive panel guard covers every declared knob, switch, input, output, and LED so UI additions require matching behavioral tests.
- Initialization, stable arrays, params, ports, LEDs, reset, and finite +/-5 V outputs.
- 1 V/oct doubling and Audio/LF ranges.
- Negative TZFM reverses phase while remaining finite; AC mode rejects DC; bias changes the signed rate.
- Phase modulation changes waveform without changing long-term base period.
- FFT/DFT assertions identify the fundamental, even-only, and odd-without-fundamental groups.
- Reset and flip are rising-edge only. Balanced AM handles positive, zero, and negative modulation.

## Implementation Plan

- Module ID/category: `complex-vco` / `source`.
- DSP: signed phase, limited additive harmonics, normalized balanced AM, high-pass-coupled optional TZFM.
- Factory patch: `Test: Complex VCO`, sequenced through a VCA/output with self-modulation.
- Focused validation: `npm test -- tests/dsp/complex-vco.test.js tests/rack/module-contracts.test.js tests/research/module-queue.test.js`.
- Known assumption: exact analogue transfer curves are approximated; contracts above are normative.

## DSP Audit (2026-07-11)

- **Focused coverage**: audio/LF tracking, signed through-zero FM, phase modulation, harmonic separation, balanced AM, sync, reset, buffer identity, and voltage bounds are covered by `tests/dsp/complex-vco.test.js`.
- **Measured status**: the 44.1/48/96 kHz by 128/512-sample matrix completed 23 scenarios per configuration with zero errors or voltage flags, finite/stable buffers, and a measured maximum of 477.9 us/block.
- **Next action**: profile additive partial count at low fundamentals before increasing the 31-harmonic ceiling.

## Individual Contract Audit (2026-07-30, complete)

- Every pitch/modulation/trigger input now declares the voltage and normal that
  DSP implements. Reset clears all nine stable input buffers in place,
  restoring +5 V TZFM and balanced-AM normals while leaving their identities
  intact; obsolete routed-buffer replacement logic was removed.
- Additive even/odd partials now fade smoothly through the 0.40-0.45
  sample-rate guard band instead of disappearing at an integer harmonic count.
  The measured 13th-partial boundary falls from 0.1736 V to 0.000046 V.
- The triangle core is now an odd-harmonic Fourier series with the same smooth
  Nyquist fade. On the coherent 1.536 kHz-core / 16.384 kHz fixture, reflected
  derivative-corner power is 62.24 dB below the former analytic triangle.
- Focused tests cover all controls and switches, 1 V/oct, exponential and
  signed through-zero FM, AC/bias behavior, phase modulation, reset/flip edge
  rules, all spectral groups, balanced AM and normals, LEDs, rails, and reset.
- The strict 44.1/48/96 kHz by 128/512 matrix completes all 23 scenarios with
  finite output, zero voltage flags, stable buffers, and a maximum 5.000 V
  observed peak. The bounded 31-partial process remains allocation-free; the
  largest Node diagnostic observation was 775.9 microseconds per block.

## Panel layout plan (2026-11-28)

Two tuning controls lead the modulation trimmers. Three columns of sockets can carry all five oscillator outputs and nine inputs below the switches. The baseline is the 12 HP panel in the November 28 rack capture. Check the 6 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 108 px (6 HP) with 25 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Let the stock dial row wrap the two full-size tuning controls and smaller timbre controls into evenly spaced groups. In the native v6 reference, the closest knob pair (coarse/fine) had 2 px of clear space, and the closest jack pair had 8 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 6 HP panel in Industrial light and dark measured 8 px between knobs and 8 px between jacks at the closest pair. All 25 interactive targets stayed reachable and the panel contained every visible caption.

## Harmonic evaluation trial (superseded)

Evaluate the same 31 partials by trigonometric recurrence within each sample. Restart from the instantaneous phase every sample so sync, phase CV and through-zero FM keep their existing timing. Keep the Nyquist taper, weights and soft limit. Compare the fundamental, even, odd and triangle outputs against direct Fourier sums at 44.1, 48 and 96 kHz, including phase modulation and reversed phase travel. This reduces transcendental evaluations at low pitches, where the most harmonics survive. [NIST trigonometric identities](https://dlmf.nist.gov/4.21)

Below the pitch where all 31 partials fit under the existing alias taper, the same Fourier series is periodic in phase alone. Tabulate its even, odd and triangle sums together with their analytic derivatives. Cubic Hermite interpolation between adjacent entries preserves high harmonics under phase modulation. Above that pitch keep the per-frequency taper and direct recurrence. Tables are shared across instances and both ranges. Check the crossover and direct-sum voltage errors before retaining this path. [NIST Hermite interpolation](https://dlmf.nist.gov/3.3)

A 480,000-sample A/B across 44.1, 48 and 96 kHz with pitch modulation, reversal and reset had a maximum absolute difference of 0.000000477 V across all outputs.

## 2026-11-30 exact harmonic evaluation plan

The interpolation and recurrence trial above can change individual float32 samples. Use the direct sine/cosine sums from revision `7fc027d` as the oracle for every output voltage. Retain the original partial order, division and rounding, signed phase and Core's independent oscillator. Compare reusing constant reciprocal weights, normalization sums and stationary pitch/fade coefficients with computing them again for every sample. Keep the same 31-partial limit, audio-rate guard-band fade, balanced AM, reset and flip timing. Exercise full-band bass, a taper crossing, high notes, phase CV and signed through-zero FM at 44.1, 48 and 96 kHz. Require bit-identical float32 buffers, including the separately available Core signal. Measure the complete warmed callback on the PYRRHIC setting. This is an internal calculation change and introduces no patch or panel controls.

The direct-sum implementation passed 24 module tests. The regression compares each of five output buffers against an independently evaluated direct Fourier series and detects the interpolation error in all three rates. Against revision `7fc027d`, 480,000 output samples yielded zero maximum and RMS difference at 44.1, 48 and 96 kHz. All 138 strict voltage audit scenarios passed. [Focused tests](../../tests/dsp/complex-vco.test.js)

On an M2 Max with Node 22 at 48 kHz, a 128-frame callback using PYRRHIC's `subVco` parameters and synthetic pitch, phase, TZ FM and AM inputs took 2–4% less time in two short independent trials. Each warmed both versions for 512 blocks, then alternated 16 batches of 96 callbacks per version. The high-pitch steady case took 4–9% less time. A moving high-pitch case ranged from 1% faster to 6% slower. These work estimates are sensitive to host load. Most oscillator CPU still goes to directly evaluating the released trigonometric sums.
