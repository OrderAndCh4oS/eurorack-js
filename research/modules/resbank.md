# Resonator Bank (resbank)

## Implementation Plan for the November 2026 correction

Normalize the `resbank` Modal resonators' external band-pass drive for their pole radius. For the internal strum excite each mode with its pickup weight and pole angle, so low notes and long decays keep headroom. Preserve frequency, Odd/Even routing, per-voice histories, polyphonic tails, the two string models and the LED contract. Test a single unloaded strike and a small DC input after Strum. [Mutable Instruments Rings source](https://github.com/pichenettes/eurorack/tree/master/rings)

Run the focused DSP tests, strict voltage matrix and full unit suite on `main`. Measure the level change in the two public patches using the modal strum.

## Research Status

- Queue status: `spec-ready` before implementation.
- Target: feature-faithful main-panel adaptation of Mutable Instruments Rings under a distinct project name.
- Models: modal resonator, sympathetic strings, and dispersive/modulated string; 1/2/4 voice tail polyphony.

## Sources

### Primary sources

- [Rings manual](https://pichenettes.github.io/mutable-instruments-documentation/modules/rings/manual/) (Mutable Instruments, 2015; accessed 2026-07-13) defines the three models, polyphony, normalizations, controls, odd/even outputs, 1 V/oct behavior, and damping from under 100 ms to about 10 seconds.
- [Rings original description](https://pichenettes.github.io/mutable-instruments-documentation/modules/rings/original_blurb/) records the design intent: an external or internal exciter driving resonant structures rather than a conventional oscillator voice.
- [Rings open-source page](https://pichenettes.github.io/mutable-instruments-documentation/modules/rings/open_source/) and [MIT-licensed source repository](https://github.com/pichenettes/eurorack/tree/master/rings) expose the reference modal filters, string waveguides, voice allocation, excitation, and limiting code.

### DSP, history, and observed behavior

- [Julius O. Smith, Physical Audio Signal Processing](https://ccrma.stanford.edu/~jos/pasp/) covers modal synthesis, digital waveguides, loop filters, fractional delay, and dispersion.
- [Karplus and Strong, Digital Synthesis of Plucked-String and Drum Timbres](https://doi.org/10.1016/0148-9267(83)90215-X) is the foundational plucked-string loop reference.
- [Mutable Instruments Rings overview](https://pichenettes.github.io/mutable-instruments-documentation/modules/rings/) links manufacturer and independent demonstrations. Listening targets are long overlapping tails, hollow position notches, metallic inharmonic modes, and playable single-CV normalization.
- Local comparisons: `research/modules/pluck.md`, `research/topics/filters.md`, and `research/topics/oscillators.md`.

## Source Quality And Scope

- The reference firmware is MIT licensed, but the implementation remains idiomatic JavaScript and copies no lookup tables or trademarked panel identity.
- Main-panel behavior is in scope. Calibration, firmware loading, reverb/FM easter eggs, and undocumented modes are not.
- Hardware mixes both components when only one output is patched. The engine cannot observe output connection state, so the app exposes a dedicated `mix` output alongside `odd` and `even`.

## Panel Contract

### Metadata

- ID/name/category: `resbank` / `RESBANK` / `filter`
- Width/color: 14 HP / `module-color-three`

### Parameters

| Param | Range | Default | Behavior |
| --- | --- | --- | --- |
| `frequency` | 0-1 | 0.45 | Coarse pitch across five octaves in semitone steps. |
| `frequencyAmt` | -1..1 | 0 | Bipolar frequency-CV attenuverter; unpatched normal gives fine tune behavior. |
| `structure`, `brightness`, `damping`, `position` | 0-1 | model-specific musical defaults | Main resonator controls. |
| `structureAmt`, `brightnessAmt`, `dampingAmt`, `positionAmt` | -1..1 | 0 | Bipolar CV attenuverters. |
| `model` | 0,1,2 | 0 | Modal, Sympathetic, String. |
| `polyphony` | 0,1,2 | 0 | 1, 2, or 4 voices. |

### Inputs and outputs

| Direction | Port | Signal | Normal/behavior |
| --- | --- | --- | --- |
| Input | `vOct` | `cv` | 0 V; 1 V/oct. |
| Input | `frequencyCv` | `cv` | 1/12 V when unpatched so its attenuverter becomes fine tuning. |
| Input | `structureCv`, `brightnessCv`, `dampingCv`, `positionCv` | `cv` | 0 V; +/-5 V spans the control through its attenuverter. |
| Input | `strum` | `trigger` | >=1 V rising edge; unpatched enables pitch-step/transient detection. |
| Input | `audio` | `audio` | External excitation; unpatched enables internal pulse/noise exciter. |
| Output | `mix`, `odd`, `even` | `audio` | Explicit sum and complementary components, each +/-5 V. |

- LEDs `model` and `voice` indicate selected model and the most recently allocated voice.

## Voltage And Behavioral Contract

- Audio is nominal +/-5 V; internal limiter/soft saturation prevents runaway feedback.
- Pitch follows 1 V/oct around the coarse root. Frequencies are limited below 0.45 * sample rate.
- A strum freezes the old voice tail and allocates the next voice round-robin.
- With unpatched audio, Modal strikes each mode with a single impulse scaled for its frequency and pickup position. The string models use a short noise burst.
- With unpatched strum, a meaningful V/oct step triggers; if V/oct is also unpatched, a sharp external audio transient triggers.
- Reset clears filters, delay lines, detectors, voice allocation, outputs, and LEDs.

## DSP Plan

### Modal model

Run parallel two-pole band-pass resonators. `structure` bends modal spacing between harmonic and inharmonic ratios, `brightness` weights high modes and exciter cutoff, `damping` maps Q/decay, and `position` applies sinusoidal pickup/excitation weights. Use approximately 60, 28, or 12 modes for 1, 2, or 4 voices.

### Sympathetic model

Use several fractional-delay comb strings tuned from unison through fifth/octave-related ratios according to `structure`. The active string receives the exciter; the others receive a bounded sympathetic feed. Brightness and damping control the loop low-pass and gain.

### String model

Use one extended Karplus-Strong delay per voice with fractional linear reads, one-pole loss filtering, a short all-pass dispersion section, and slow bridge-position modulation derived from `structure`. Position shapes excitation and the two pickup outputs.

All arrays and delay lines are allocated in `createDSP()`. Per-sample coefficients are clamped and finite. Module-specific helpers remain inside the module file.

## Assumptions And Deviations

- The AudioWorklet reports input connection lifecycle separately from stable
  sample buffers. Audio/Strum normalizations use that state, so patched silence
  remains distinct from an unpatched port.
- Exact fixed-point firmware lookup tables and hidden algorithms are not copied.
- The explicit `mix` output is a software-panel adaptation and the documented default for mono patches.
- Resolution reduction is a deliberate CPU/fidelity trade-off also present in the reference behavior.

## Test Targets

- An exhaustive panel guard covers every declared knob, mode button, input, output, and LED so UI additions require matching behavioral tests.
- Contract, stable buffers, voltage bounds, finite output, reset, and LEDs.
- Modal impulse rings at the requested pitch; structure/brightness/damping/position each measurably change spectrum or decay.
- Sympathetic and string modes are non-silent and spectrally distinct.
- 1 V/oct approximately doubles the root response.
- Internal and external excitation paths, pitch-step auto-strum, explicit strum, held-high behavior, and 1/2/4 voice overlap.
- `mix` approximates a bounded combination of the complementary outputs.

## Implementation Plan

- Module ID/category: `resbank` / `filter`.
- DSP: independent JS modal filters and fractional-delay strings informed by the cited MIT source and physical-model literature.
- Factory patch: `Test - Resonator Bank`, sequenced via internal exciter into stereo output.
- Panel validation: the six CV sockets use a three-column, two-row grid so
  jack bodies and labels remain distinct at the module's 14 HP width.
- Focused validation: `npm test -- tests/dsp/resbank.test.js tests/rack/module-contracts.test.js tests/research/module-queue.test.js`.
- Full validation must retain the current DSP-audit timeout.

## DSP Audit (2026-07-11)

- **Focused coverage**: modal/string models, controls, excitation paths, pitch tracking, voice allocation, reset, buffer identity, and voltage bounds are covered by `tests/dsp/resbank.test.js`.
- **Measured status**: the 44.1/48/96 kHz by 128/512-sample matrix completed 25 scenarios per configuration with zero errors or voltage flags, finite/stable buffers, and a measured maximum of 535.6 us/block. Modal coefficients are updated per block/voice rather than per sample.
- **Next action**: listening-test long 4-voice tails and remeasure if modal resolution or feedback limits change.

## Individual Contract Audit (2026-07-30)

- **Normalization defects found**: the module scanned each block for nonzero
  Audio samples and high Strum values to infer patch state. A patched silent
  Audio input therefore invoked the internal exciter, while a patched-low Strum
  input incorrectly left pitch-step and audio-transient auto-strumming enabled.
- **Remediation**: Audio and Strum use AudioWorklet connection lifecycle state.
  The internal exciter is available only when Audio is unpatched; automatic
  pitch/audio allocation is available only when Strum is unpatched. Connected
  silence and disconnect restoration have explicit regressions.
- **Voltage/reset contract**: V/Oct and the four attenuverted CVs explicitly
  declare -5..+5 V. Reset clears every stable input/output and detector/voice
  state while restoring Frequency CV's documented 1/12 V normal.
- **Coverage**: focused tests exercise all three models, all controls and CV
  attenuverters, 1 V/oct, 1/2/4 voices, explicit/internal/external excitation,
  exact cable normals, trigger threshold/held state, three outputs, LEDs,
  reset, rails, finite samples, and stable buffers.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512 matrix
  completed all 25 scenarios with no errors or voltage flags, stable buffers, a
  5 V peak, and a worst observed advisory runtime of 489.9 microseconds/block.
- **Status**: complete for the documented Rings-inspired adaptation.

## Implementation Plan for 2026-11-28

**Verify the Modal repair under realistic excitation.** The repaired default strum reached 2.50 V. Sweep Structure, Brightness, Damping and Position in each actual model, then strum repeatedly at low pitch and maximum decay with 1/2/4 voices. Compare internal excitation with a short external impulse and a sustained input containing small DC. Record modal frequency, decay by band, signed mean, rail occupancy and recovery following silence at Odd/Even separately and in mono. Switch model and polyphony while the prior tail is loud. [Measured repair](../sound-engineering-review.md) · [Mutable Instruments Rings manual, excitation, models and output splitting](https://pichenettes.github.io/mutable-instruments-documentation/modules/rings/manual/)

Use *Salt Horizon* r3 and *Night Freight* r3 at original settings. With level-matched strikes, compare a short wood-like body and a slowly decaying metal body to identify which existing control or model lacks range. Only propose a gain law or further damping if a reproducible rail, runaway tail, tuning error or musical limitation survives those comparisons. Record the settings producing the issue so the repair can be narrow. [Current resonator normalization](../../src/js/modules/resbank/index.js)

On f9ef573, a connected +0.02 V external signal at 48 kHz with a single Strum, minimum pitch and maximum Damping left +0.004970 V (Sympathetic) and +0.006816 V (String) on Mix over seconds 2–3. Modal measured +0.00000006 V. Reject DC on external excitation to the two string models only. Internal strikes retain their original gain. Also test suspended polyphony voices when changing models with a ringing tail.

### External DC and model changes, 28 November 2026

The external input to the two string models now rejects DC at 7 Hz. Both passed the ±2 mV target at all three outputs on the 20 mV bias fixture. Changing model during a loud tail previously let suspended modal states reappear at 2.44 V after 10.7 seconds in String. Reducing four voices to one left all four marked active. Changing models now clears their resonator histories, dropping voices clears those states, and retained voices discard modes outside the new resolution. Internal strikes retain the existing gain law. [Regression tests](../../tests/dsp/resbank.test.js)

At 48 kHz/128, a 60 s four-voice run at 20 Hz with maximum decay, repeated external impulses and +20 mV input returned to a final mean below 1 µV in all three models. DSP-only p99 was 51/150/95 µs for Modal/Sympathetic/String on an Apple M2 Max, Node 22.22.2. With the internal exciter, 5.28 strikes/s through 40 s, maximum Damping and a slow Structure/Brightness/Position sweep, all nine model/polyphony combinations stayed finite. Modal Mix reached 4.99 V on 7.87%, 4.90% and 2.25% of samples in 1/2/4 voices. Its last-second mean after 19 s of release stayed within 0.00006 V. String modes had zero near-rail samples. The long-decay Modal bank can still compress dense repeated strikes at its output rail. [60-second external impulse fixture](../experiments/drone-strings-measurements.mjs)

## 2026-11-28 panel-width review

### Implementation Plan

The 14 HP rack capture and a Chromium trial at 10 HP established the layout baseline. Keep each frequency, structure, brightness, damping and position control beside its attenuverter. Stack the two excitation jacks alongside the two three-column signal groups. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 180 CSS px at 10 HP. Both Factory and plain skins kept all 27 controls and jack targets accessible, with 20 and 32 px knob faces and 22 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 6.56 px apart and jack bodies 2 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Keep all five knob/attenuverter pairs. Try a vertical output bank beside the six modulation jacks and two excitation inputs, with space between the two model-selection banks. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 27 targets at 10 HP. The closest painted knob edges measured 8.5 px apart, and the closest jack edges measured 9 px apart. Both colors passed the panel-boundary, collision and target-center checks.


## 2026-12-01 Zero-allocation voice processing, modal coefficient caching, and denormal/sample-rate hygiene

### Plan and results

Baseline reference is `3385884` on Apple M2 Max (Node v26.13.0, 48 kHz, 128 frames). `processModal()` returned a fresh `[odd, even]` array per active voice per sample, `processStrings()` allocated a fresh `ratios` array inside the 4-string inner loop plus `[left, right]` per sample, `voiceCount()` allocated `[1, 2, 4]` per block, `modalCoefficients()` recomputed up to 60 `Math.exp`/`Math.cos`/`Math.sin` partials every block for steady voices, `lastEnergy` used an unscaled `0.999` per-sample decay, and modal/string state variables lacked denormal flushing.

Changes:
- Stored `(outOdd, outEven)` and `stringRatios` (`Float64Array(4)`) directly on each preallocated voice object and hoisted `VOICE_COUNTS`.
- Cached `modalCoefficients()` per voice across `(frequency, structure, brightness, damping, position, resolution)`.
- Scaled `energyDecay` to `sampleRate` (matching `0.999` at 44.1 kHz) and flushed sub-`1e-24` recursive modal, dispersion, loss, and bias states to exact `0`.

Measured over 2,000 warmed 128-frame blocks at 48 kHz:
- Poly-4 modal (`model = 0`, `polyphony = 2`): **34.7 → 31.6 µs/block (1.10× faster)**, `maxDiff = 0.000e+0`
- Mono 60-mode (`model = 0`, `polyphony = 0`): **42.2 → 41.6 µs/block**, `maxDiff = 0.000e+0`
- Eliminated ~882k–1.9M heap array allocations/sec in active polyphonic/sympathetic modes; all 31 tests in `tests/dsp/resbank.test.js`, subnormal checks in `tests/audio/dsp-audit-fixes.test.js`, and the strict `audit:dsp` matrix pass.
