# Ensemble Oscillator (ensemble-vco)

## Implementation Plan for the November 2026 correction

Pulsar compresses the active waveform into part of each cycle. Apply the silent interval to the shaped voice so even Chebyshev orders cannot turn the gap into DC. Keep phase and Cross FM running during the gap. Test the mono and stereo outputs for centered pitched energy with Pulsar and Cheb together. The existing knobs, CV inputs, outputs, LEDs and saved scales carry over. [4ms Ensemble Oscillator manual](https://4mscompany.com/media/ENOSC/manual/Ensemble-Osc-manual-v1.1f.pdf)

Run the oscillator tests, strict voltage matrix and full unit suite on `main`. All seven public patches using ENSEMBLE select Fold warp. A dedicated Pulsar and Cheb patch exercises the affected combination.

## Research Status

- Queue status: `spec-ready` before implementation.
- Target: feature-faithful main synthesis and performance workflow of the 4ms Ensemble Oscillator, implemented independently and named generically.
- Distinct role: one coherent chordal/timbral source rather than a rack of detuned copies of the current VCO.

## Sources

### Primary sources

- [4ms Ensemble Oscillator product page](https://4mscompany.com/enosc.php) (accessed 2026-07-13) specifies 16 sine-based oscillators, 30 writable scales in three groups, Twist/Warp/Cross-FM algorithms, stereo and freeze modes, two 1 V/oct inputs, +/-5 V CV, and 2.5 V gate thresholds.
- [Ensemble Oscillator manual v1.1f](https://4mscompany.com/media/ENOSC/manual/Ensemble-Osc-manual-v1.1f.pdf) (4ms Company and Matthias Puech, 2020; accessed 2026-07-13) defines every control, scale repetition, crossfading, Learn, Freeze, and stereo algorithm.
- [4ms `enosc` firmware](https://github.com/4ms/enosc) (accessed 2026-07-13) is the official implementation reference for scale tables, quantization, phase distortion, wave shaping, and modulation order. Its licence must be checked before any direct reuse; this implementation copies no firmware code.

### Context, demos, and DSP references

- The official product page links manufacturer and independent demonstrations including Loopop, SonicState, and Perfect Circuit. Observed targets include pure additive chords, organ/string clusters, metallic cross-FM, narrow pulsar tones, and stereo detuned motion.
- [Julius O. Smith, Sinusoidal Modeling](https://ccrma.stanford.edu/~jos/sasp/Sinusoidal_Modeling.html) supports additive oscillator banks and amplitude normalization.
- [Casio CZ phase-distortion patent US4631726A](https://patents.google.com/patent/US4631726A/en) provides historical phase-distortion context; the manual remains normative for the three Twist mappings.
- Local anti-aliasing and oscillator guidance: `research/topics/anti-aliasing.md` and `research/topics/oscillators.md`.

## Source Quality And Scope

- Manufacturer documentation wins for algorithms, ranges, and electrical behavior. Reviews/demos establish musical targets only.
- Core panel modes, Learn, Freeze, custom scales, and stereo are in scope. Hardware calibration, bootloader, firmware update, and physical shift-button gestures are out.
- The app uses explicit controls for shift functions. It also exposes `mono` because the engine cannot implement Out A normalization based on whether Out B is connected.

## Panel Contract

### Metadata

- ID/name/category: `ensemble-vco` / `ENSEMBLE` / `source`
- Width/color: 16 HP / `module-color-seven`

### Parameters

- Pitch/scale: `root`, `pitch`, `fine`, `spread`, `scale`, `scaleGroup`, `detune`, `oscillatorCount`.
- Mix/timbre: `balance`, `crossfade`, `crossFm`, `crossFmMode`, `twist`, `twistMode`, `warp`, `warpMode`.
- Performance: `stereoMode`, `freezeMode`, `freeze`, `learnMode`, `learnNote`, `scaleMemory`.
- `scaleMemory` is a sparse object of slot indexes to arrays of up to 16 finite semitone offsets. It is a patch-persisted parameter; factory scales remain immutable constants.

### Inputs

| Port | Signal | Behavior |
| --- | --- | --- |
| `root`, `pitch` | `cv` | Independent 1 V/oct inputs, practical -2..+6 V. Root moves on the scale grid; Pitch transposes continuously after quantization. |
| `scaleCv`, `spreadCv`, `balanceCv`, `crossFmCv`, `twistCv`, `warpCv` | `cv` | Bipolar +/-5 V offsets around panel controls. |
| `learn`, `freeze` | `trigger` | Rising edge above 2.5 V. Learn samples Pitch while Learn mode is active; Freeze toggles the selected subset. |

### Outputs and LEDs

- `mono`, `outA`, and `outB` are +/-5 V audio. Mono includes all active oscillators; A/B use the chosen stereo allocation.
- LEDs `learn`, `freeze`, and `scale` report modes and scale changes.

## Synthesis Contract

- Oscillator count is 1-16. Voices start as sine oscillators placed on the selected scale grid.
- Scale groups: 10 equal-tempered sets, 10 unquantized octave-repeating sets, and 10 free-interval repeating sets. Root/Spread crossfade smoothly between adjacent allowed pitches; Pitch is continuous.
- Cross FM modes: root modulates all, each modulates the next, or highest modulates all.
- Twist modes: Ramp phase skew, Pulsar phase compression, and Crush phase quantization.
- Warp modes: Fold (up to six folds), Cheb (orders up to 16), and Segment (eight piecewise shapes).
- Stereo modes: odd/even, low/high halves, and root/rest.
- Freeze modes: root only, lower subset, and odd-numbered oscillators. Frozen pitch state ignores pitch/grid controls but still receives timbre and balance changes.

## Learn And Persistence

- Entering Learn mode targets the selected scale slot. `learnNote` plus Add stores a semitone offset; Delete removes the last note; Fine adjusts it.
- A rising edge on `learn` samples the `pitch` input and appends a note.
- The Add, Delete and Factory panel actions edit the selected slot on the
  rising control transition. The same transaction applies to MIDI and offline
  edits. Repeated high values must leave the slot unchanged until release.
- Leaving Learn mode writes a new immutable `scaleMemory` object through `onParamChange`; Reset Factory removes the selected override.
- Patch v3 already accepts nested finite-number parameter values, so no schema version or legacy migration is added.

## DSP Plan

Maintain 16 normalized phases and per-voice current/target pitch. Build target pitches from group/scale/root/spread, then slew/crossfade between grid notes using `crossfade`. Apply continuous Pitch and fine tuning, detune symmetrically, then calculate all base sines before Cross FM so algorithms use a stable previous-sample modulation vector. Apply Twist to phase, Warp to the twisted sine, balance weights, and stereo routing. Normalize by active weighted energy and soft-limit outputs.

Factory scale data is project-authored from standard interval sets and harmonic series; do not copy proprietary tables. Learned overrides are validated, sorted, de-duplicated, limited to 16 notes, and required to include 0 semitones.

## Assumptions And Deviations

- Explicit mode controls replace shift gestures for discoverability and MIDI mapping.
- A sparse patch-local scale memory replaces hardware global nonvolatile memory, making shared patches deterministic.
- Crossfading and waveform algorithms target documented behavior, not bit-identical firmware output.
- No changes are made to `vco`, `wavetable`, `chorus`, or other existing module DSP.

## Test Targets

- An exhaustive panel guard covers every declared knob, mode button, action, input, output, and LED; custom actions are also exercised through the rendered UI.
- Contract, stable 16-voice state, finite +/-5 V outputs, LEDs, reset, and no process-time allocation.
- Oscillator-count normalization and 1 V/oct Pitch transposition.
- Representative ratios from every scale group and smooth Root/Spread movement.
- Each Cross FM, Twist, Warp, stereo, and freeze mode produces its documented distinct behavior.
- Learn input threshold/edge behavior, add/delete/fine actions, factory reset, finite scale validation, and patch encode/decode round-trip.
- Mono and stereo energy remain useful and bounded at 1 and 16 voices.

## Implementation Plan

- Module ID/category: `ensemble-vco` / `source`.
- DSP: 16 preallocated sine-derived voices with scale quantization, modulation, shaping, freeze, and stereo routing.
- UI: custom renderer with `telemetry: { fields: [], methods: [] }`; full declarative UI contract remains available to validation and patch serialization.
- Factory patch: `Test: Ensemble VCO`, slowly modulated through output.
- Focused validation: `npm test -- tests/dsp/ensemble-vco.test.js tests/rack/module-contracts.test.js tests/research/module-queue.test.js`.
- Known constraint: keep the existing full-audit timeout; no timeout increase without measured evidence.

## DSP Audit (2026-07-11)

- **Focused coverage**: voice normalization, scale groups, pitch, shaping/FM/stereo/freeze modes, learned-scale persistence, reset, buffer identity, and voltage bounds are covered by `tests/dsp/ensemble-vco.test.js`.
- **Measured status**: the 44.1/48/96 kHz by 128/512-sample matrix completed 44 scenarios per configuration with zero errors or voltage flags, finite/stable buffers, and a measured maximum of 669.1 us/block.
- **Next action**: profile 16-voice deep-shaping modes before adding further oscillators or oversampling.

## Individual Contract Audit (2026-07-30, complete)

- All eight continuous CV inputs now declare bipolar -5..+5 V with 0 V
  normals; Learn and Freeze retain their documented 0-10 V, >2.5 V trigger
  contracts. Reset clears every stable input and all oscillator/freeze/cache
  state in place.
- Root, Pitch, Scale, Spread, and Balance CV are now evaluated for every sample.
  They previously read only sample zero, ignoring the rest of each render
  quantum and adding up to one block of modulation latency. A half-block Pitch
  step now leaves the final voice frequency exactly one octave above the
  first-half value.
- The patch/UI `freeze` parameter is synchronized into worklet DSP. Previously
  the custom UI toggled only its main-thread mirror, while production audio
  responded solely to the Freeze jack.
- Cross-FM now snapshots all 16 previous-sample sines before processing any
  voice, removing voice-order dependence from the root/chain/highest
  modulation algorithms. Frequencies and weights for inactive voices are
  cleared when oscillator count falls.
- Learned scale sanitization is cached by immutable `scaleMemory` identity and
  slot, avoiding repeated array allocation during ordinary audio processing.
  Learn-edge edits remain bounded, infrequent state events.
- Deep Pulsar/Crush and segmented/folded shaping intentionally generate
  discontinuous, broadband digital spectra as part of the documented modes;
  this audit preserves that character rather than silently smoothing the mode.
- The strict 44.1/48/96 kHz by 128/512 matrix completes all 44 scenarios with
  finite output, zero voltage flags, stable buffers, and a maximum 5.000 V
  observed peak. After per-sample CV correction, the largest Node diagnostic
  observation is 871.7 microseconds per block.

## Implementation Plan for 2026-11-28

**Brass waveform and independent drift.** Hold a root, fifth and octave at fixed detune for 60 seconds. First compare the current sine-derived sum with a band-limited saw at zero drift. Then keep the waveform fixed and vary only slow per-voice drift. Measure pitch-center deviation, differences between the voices, beat rate, and mono bass through the stereo pair. Compare a deterministic, bounded random walk with slowly interpolated random targets. Test reset/seed recall, Freeze behavior and tuning when voices enter or leave a scale. [4ms Ensemble Oscillator, oscillator-to-scale mapping](https://4mscompany.com/enosc.php) · [Oberheim OB-X8 user's guide, Vintage and calibration (2022)](https://oberheim.com/wp-content/uploads/2022/08/OB-X8-Users-Guide-1.0.pdf)

Audition *Solaris 168* r1 and a sparse brass fifth, dry and through two matched filters. At 16 voices measure CPU and high-note spurs under the existing warp and cross-modulation controls. Choose drift depth and time scale at both low and high notes. Preserve legacy wave/zero drift and the saved learned scales. A measured description in cents and seconds is more useful to a patch author than a claim of vintage authenticity. [Current oscillators and scales](../../src/js/modules/ensemble-vco/index.js)

Select Brass with a panel switch in the existing 16 HP. Brass uses a saw with PolyBLEP edge correction and a high-register handoff to its sinusoidal fundamental. Render nonlinear Twist and Warp at two samples per output and low-pass the result before decimation. Drift at full travel has a maximum excursion of six cents per voice. Each oscillator walks between independent deterministically seeded targets over roughly two to six seconds. Freeze captures the instantaneous drifted pitch. Reset restores each seed. Sine and zero drift are the saved defaults.

### Brass and drift results, 28 November 2026

A single 6,463 Hz brass note first produced a −29.9 dBc folded partial with 2× PolyBLEP alone. In the upper register the final design crossfades to a short additive saw, dropping each harmonic before output Nyquist. The same coherent 8,192-frame probe now measures −101.8 dBc. At low pitch the nonlinear Twist/Warp run twice per frame before decimation. At full Warp with 16 drifting unison voices and 0.7 Cross FM, output DC rejection after saturation lowered the 60 s mean from −0.02991 V to −0.000021 V. The final one-second window measured +0.001843 V, peak 5 V, RMS 1.998 V and near-rail occupancy 0.0008%. Independent drift stayed within 5.96 cents. The first voice held its captured drifted pitch during Freeze. Median/p95/p99 DSP-only times on an Apple M2 Max with Node 22.22.2 were 318/380/444 µs at 48 kHz/128 frames. [Stress and level-matched fifth/octave WAVs](../experiments/drone-strings-measurements.mjs) · [Regression assertions](../../tests/dsp/ensemble-vco.test.js)

Sine, static Brass and drifting Brass have matched eight-second stereo excerpts. Hardware matching and listening preference remain unmeasured. The Factory sine with zero Drift uses the prior phase/shape and summing operations.

## Panel layout plan (2026-11-28)

The tuning and mode banks have substantial horizontal gaps. Two rows of five CV jacks and wrapped edit actions preserve each control. The baseline is the 16 HP panel in the November 28 rack capture. Check the 10 HP layout at native scale in both skins for complete labels, clear socket separation, and unchanged control hit sizes. The [rack renderer](../../src/js/ui/renderer.js) supplies the existing controls and bindings. This change is confined to panel presentation and retains the saved patch and audio contracts.

Chromium rendered the revised panel at 180 px (10 HP) with 51 control and socket targets. All four light/dark and skin combinations passed the bounds, overlap, and pointer-center checks. The [catalogue audit](../topics/panel-layout-audit.md) records the original and revised widths.

## Industrial control spacing plan (2026-11-29)

Increase the three-output jack spacing and separate independent action buttons. Keep the compact three-way selectors grouped by function. In the native v6 reference, the closest knob pair (balance/twist) had 10 px of clear space, and the closest jack pair had 3 px. Compare both Industrial appearances against the [module renderer](../../src/js/ui/renderer.js) at 18 px per HP. Measure closest painted-circle edges including diagonal and cross-row pairs, with 8 px as the dial spacing target. Check caption and socket visibility while retaining the existing rack width and patch bindings.

Native Chromium captures of the 10 HP panel in Industrial light and dark measured 10 px between knobs and 8 px between jacks at the closest pair. All 51 interactive targets stayed reachable and the panel contained every visible caption.

## Brass processing cost · Implementation Plan (2026-11-30)

At revision `7fc027d` each drifting voice renders the sine mix even when the settled Brass output uses only its two band-limited subsamples. Pitch CV also triggers a repeat search through the scale when the spread, scale and root stay fixed. Cache the quantized pitches independently of global Pitch, preserve sample-rate modulation, and avoid the inaudible sine mix after the crossfade settles. Retain the previous shaped sine wherever subsequent Cross FM can read it, including a modulation change at the first frame of a new block. A lower oversampling factor would change the documented high-register spectrum. Compare the three outputs and frequencies against the original with moving pitch, twist, drift, waveform edits, Freeze, scale edits and FM edges at several rates. Keep the existing alias test, stereo splits, phase continuity and patch defaults. Measure the six-voice setting at 48 kHz and 128 frames. [Oscillator regressions](../../tests/dsp/ensemble-vco.test.js) · [4ms Ensemble Oscillator manual](https://4mscompany.com/media/ENOSC/manual/Ensemble-Osc-manual-v1.1f.pdf)

The first prototype skipped the sine calculation once its contribution fell below 10 pV. Across 1,016,832 reference samples this changed two Float32 rounding results. The exact comparison below supersedes that prototype.

### Exact Brass crossfade plan · 2026-11-30

The proposed settled-fade shortcut changed two Float32 samples by rounding near the Brass endpoint. Restore the original shaped sine and mixed-output operation on every frame. Retain the independent scale-grid cache, mode reads and exact filter operations. Compare raw Float32 bits, including signed zero, across the complete previous three-rate test sequence before measuring CPU again.

The final implementation preserves the complete sine and Brass crossfade, including its original Float32 intermediate and arithmetic order. It saves repeated scale searches when only pitch is moving and keeps the cheaper exact fold and 49-tap FIR operations. Every one of 1,016,832 output samples, including signed zeros, matched `7fc027d` at 44.1 and 48 kHz/128 frames and 96 kHz/512 frames. The two formerly different samples now have explicit regression assertions. All 38 oscillator tests and 324 strict-voltage cases passed. [Crossfade and FM regressions](../../tests/dsp/ensemble-vco.test.js)

In the final same-run A/B on an Apple M2 Max with Node 22.22.2, the original six-voice Brass patch averaged 133.2 µs per 128-frame block in the median batch, and the revised patch averaged 112.8 µs (15.3% less thread CPU). Seven alternating warm batches of 256 blocks used identical precomputed pitch and Pulsar Twist CV, with sample rate 48 kHz and drift 0.38. Each timed batch included copying those input voltages.


## 2026-12-01 Chebyshev warp optimization

### Plan and results

Baseline reference is `3385884` on Apple M2 Max (Node v26.13.0, 48 kHz, 128 frames). `warpSample()` mode 1 evaluated `Math.cos(order * Math.acos(clamp(value, -1, 1)))` for integer orders 1–16 on every active voice sample (and twice per voice in oversampled Brass mode). Replacing that trig pair with the exact three-term Chebyshev recurrence `T_k(x) = 2x T_{k-1}(x) - T_{k-2}(x)` eliminates `Math.cos`/`Math.acos` without changing the waveform or public patch contract. A candidate shortcut skipping the sine path when `waveMix` approached 1 was rejected because it shifted the existing 96 kHz Float32 Brass interpolation boundary test by 1 ULP; keeping only the recurrence preserved both rounding-boundary assertions bit-for-bit.

Measured over 2,000 warmed 128-frame blocks at 48 kHz (16 voices, `warpMode = 1`):
- Brass + Chebyshev (`warp = 0.65`, `twist = 0.35`): **570.8 → 386.1 µs/block (1.48× faster)**, `maxDiff = 0.000e+0`
- Sine + Chebyshev + FM (`warp = 0.72`, `crossFm = 0.4`): **190.0 → 115.2 µs/block (1.65× faster)**, `maxDiff = 0.000e+0`
- All 38 unit tests in `tests/dsp/ensemble-vco.test.js` and the strict `audit:dsp` matrix pass.
