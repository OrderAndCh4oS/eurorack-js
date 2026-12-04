# DSP And Sound Engineering Audit

Last rack-wide audit 2026-11-28.

The rack now has 95 core definitions, including four flagship drum voices and three desk processors. The July baseline below covered the first 62. [Module research](modules/)

The November 28 follow-up contains measurements for HAT, VERB and TAPE, exposure across 34 published patches, and validation of three new instruments and seventeen upgrades. [Upgrade priorities and public listening fixtures](topics/dsp-upgrade-review.md#research-order-and-listening-comparisons) · [Evaluation method for future changes](topics/evaluating-module-sound.md)

## December 2 KAPUTT glitch effect

KAPUTT adds a twelve-pad, clocked glitch effect over a twelve-second stereo ring, ported from the Kaputt web instrument. Across all twelve effects at three amounts, plus overlapping holds, it matched the web engine to Float32 rounding at 48 kHz. Its two rings take 4.6 MB per instance at 48 kHz, the largest fixed allocation of any core module. Warmed p99 stayed below 250 µs per 128-frame block. Listening remains open. [KAPUTT](modules/kaputt.md)

## November 30 mixer headroom, fractional holds and granular reverb

In a 24-second seeded render of the saved 29-module PYRRHIC rack, revision `8a8a42d` produced 246 samples exactly at ±5 V across the two DJ FILTER outputs and 674 across the COMP outputs. The corrected engine produced zero at both stages. COMP peaked at 4.971 V on the left and 4.966 V on the right. A separate Chrome WebMCP run with all four corrected modules in a test rack confirmed that DJ FILTER's Over light came on for hot mixer input and cleared after a live gain reduction. [DJ FILTER headroom](modules/dj-filter.md) · [COMP overload and recovery](modules/comp.md)

CRUSH now retains the fraction of a sample left after each capture. At 48 kHz, Rate 0.24 gives a 2,978 Hz capture clock. The release rounded every hold up to 17 samples, making the clock run at 2,824 Hz. GRANULITA's four reverb diffusers now each have unity magnitude, and overlap compensation reduces the gain of dense grain clouds. For a 5 V peak, 220 Hz tone at maximum Count and Verb, the fraction of output samples within 10 mV of the rails fell from 35.8% to zero. Deliberately aligning the pitch, timing and pan of all 32 grains can still drive the output into its soft rails. [CRUSH timing](modules/crush.md) · [GRANULITA stimuli and measurements](modules/granulita.md)

All 34 published revisions in the November 30 public index matched the frozen November 28 export. Eight-second seeded stereo renders at 48 kHz were sample-identical on 23 racks. Among the other eleven, the largest RMS changes were Solaris 168 (−0.297 dB), Backscatter (−0.243 dB) and Copper & Vactrol 168 (−0.133 dB). Every other change was below 0.01 dB in absolute RMS level. Final Form's fractional CRUSH rate changed its waveform at nearly the same RMS (+0.003 dB). These comparisons cover the opening eight seconds at saved settings. [Public rack render method](experiments/public-rack-comparison.mjs)

## November 30 real-time playback and render parity

The frozen PYRRHIC rack uses 29 modules and 70 cables. In separate seeded renders at 48 kHz and 128 frames, PYRRHIC, Demo – Techno, Test – Stereo Warming Unit and Test – Ensemble VCO each ran for 24 seconds. All 9,216,000 output channel samples matched revision `7fc027d` byte for byte, as did every instrumented module port. The comparison exercised the native stereo effects. Standalone comparisons also exercised 44.1 and 96 kHz, control changes and the JavaScript fallback. [WARM](modules/warm.md) · [TAPE](modules/tape.md) · [ENSEMBLE VCO](modules/ensemble-vco.md) · [COMPLEX VCO](modules/complex-vco.md)

All 34 patches in the frozen November 28 public library export also reproduced their original stereo renders byte for byte. Eight seconds per patch at 48 kHz covered 26,112,000 Float32 channel samples, including the 238-module rack in The Shoebody Bop. [Public patch comparison procedure](experiments/public-rack-comparison.mjs)

The performance changes preserve the existing oversampling filters, oscillator harmonic counts, reverb decay and stereo paths. SHIMMER reuses filter and delay calculations. WARM and TAPE use native oversampling kernels. BD9, CLAP and SNARE PRO skip work after their internal histories have settled and resume on the trigger sample. Steady-state worklet telemetry for PYRRHIC dropped from 5,325 to 2,485 serialized bytes per update. The first update includes the full parameter snapshot and subsequent updates deliver changes, including in-place edits to structured parameters. [SHIMMER](modules/shimmer.md) · [Drum comparison fixture](experiments/drum-resting-profile.mjs) · [Worklet telemetry and profiling](../docs/architecture.md)

After the host’s background container load fell, fresh Chrome 158 sessions on an Apple M2 Max loaded the frozen rack through native WebMCP. The device ran at 48 kHz with 128-frame callbacks and a 2.667 ms deadline. Each 30-second playback window included six zero-duration `perform_controls` calls targeting 16 controls. The original and first two revised runs traced the callback for a separate five seconds. The final revised run traced the full playback window and captured 11,254 callbacks. [WebMCP tool contract](../docs/webmcp.md)

| PYRRHIC run | Callback p95 | Audio time / wall time | Device underrun events | Slowest 16-control call |
|---|---:|---:|---:|---:|
| Original `7fc027d` | 2.907 ms | 98.18% | 2,130 | 60.2 ms |
| Revised, first run | 1.210 ms | 100.003% | 0 | 3.4 ms |
| Revised, second run | 1.396 ms | 100.001% | 1,131 | 5.6 ms |
| Revised, full-window trace | 1.235 ms | 100.005% | 0 | 3.4 ms |

All three revised runs met the 1.6 ms callback and 100 ms gesture targets. Animation-frame p95 was 16.7–16.8 ms. Two runs met the zero-underrun target. The second run’s callback trace started after its device measurement, so the cause of those underruns remains undetermined. The final full-window trace peaked at 1.695 ms. A separate Matrix Mixer rack showed all 16 changing knob values during an eased gesture and released all 16 tooltips at completion.

Replacing that live matrix with 30 cascaded SHIMMER instances triggered the overload warning. The first device underrun interval arrived before the worklet’s load estimate. The badge then displayed 106% for the new rack, and an immediate output-level edit completed in 1.5 ms through WebMCP. Restoring the matrix cleared the warning and returned zero underruns in the sampled interval.

## November 28 flagship drums and desk processors

BD9, CLAP, SNARE PRO and ANVIL take a 0–10 V velocity sample on the trigger edge. An open jack yields 10 V and a patched zero yields a silent fresh strike. On identical patterns the move from 2 to 10 V raised BD9, CLAP and SNARE PRO RMS by 11.3, 14.4 and 12.3 dB. The attack spectra also brightened. In ANVIL a single clock can repeatedly reset a low note before its negative half-cycle. Its DC servo now follows the delivered output continuously through those retriggers. The three compact drum definitions match their pre-suite versions byte for byte. [BD9 tests](../tests/dsp/bd9.test.js) · [CLAP tests](../tests/dsp/clap.test.js) · [SNARE PRO tests](../tests/dsp/snare-pro.test.js) · [ANVIL tests](../tests/dsp/anvil.test.js)

WARM's stereo dry and wet signals share 36 samples of delay. Its four colors run at 4×, and the compressor, gate and EQ run at host rate. A partial wet mix under sustained DC exposed a recovery problem at the rails. Both channels now recover after disconnection, including a patched silent right channel. STRIP uses a 2× preamp followed by host-rate EQ. Modulating its mid frequency by ±5 V at 700–2,400 Hz exposed an unstable direct-form bell. The replacement preserves static EQ and continues to decay under audio-rate CV. TGATE's logic opens on the key sample. Its audio path preserves open-hat treble, and only its soft-knee residual uses antiderivative integration and oversampling. [WARM](modules/warm.md) · [STRIP](modules/strip.md) · [TGATE](modules/tgate.md)

VERB's Small Room and Dirty Room measured 0.110–0.128 s and 0.514–0.556 s at the two Time endpoints across channels and damping settings at 1 kHz. Dirty's center is down 3.01 dB at 8 kHz. COMP adds independent color selection with a default that recalls the existing transfer. TAPE opens in Studio when inserted and recalls Classic for saved patches without a record-mode field. The 60-second full-feedback Studio probe measured 0.423 mV settled DC with either polarity of excitation. [Room impulse responses](experiments/studio-bus-rooms.mjs) · [Bus stress and transfer fixtures](experiments/studio-bus-stress.mjs)

The completed suite passed 7,824 strict DSP scenarios across 94 modules, three sample rates and two block sizes. The 34 published rack snapshots loaded and produced sample-identical eight-second stereo renders against the pre-suite engine. Chromium 149 rendered and automated all seven new demos and three upgraded modules. On an Apple M2 Max, a 15-module drum rack combining all ten engines used 2 ms at p99 at 48 kHz and 1 ms at p99 at 96 kHz, with 128-frame deadlines of 2.667 and 1.333 ms. The worklet timer resolves to 1 ms. These are local measurements. [Public render comparison](experiments/public-rack-comparison.mjs) · [Drum fixtures](experiments/flagship-drum-measurements.mjs) · [Industrial voice and transient gate stress](experiments/anvil-tgate-audit.mjs)

## November 28 studio and performance upgrades

The three new instruments ship with playable rack demos. The updated modules cover velocity-sensitive percussion, stereo processing, filtered feedback, bowed and drifting voices, sample playback and clocked chord holds. All 34 public rack snapshots loaded. Eight-second seeded before/after renders stayed within 0.10 dB of their original RMS. Per-module investigations measured DC, aliases and envelopes separately, including an approximately 4.39 V steady-input offset in the previous VERB. [Results, public patch method and listening fixtures](topics/dsp-upgrade-review.md#implemented-instruments-and-listening-checks)

## Scope And Method

The audit combines four evidence layers:

1. **Contract inspection**: module metadata, controls, signal/voltage declarations, DSP state, reset, and telemetry.
2. **Automated stimulus**: deterministic audio, CV, gate, trigger, MIDI note/CC/clock, and control-extreme scenarios.
3. **Runtime matrix**: 44.1, 48, and 96 kHz at block sizes 128 and 512.
4. **Research review**: existing primary/secondary sources plus refreshed canonical references for MIDI, Compare 2, Loop, MATHS/FUNC, and analyzer behavior.

The harness measures finite samples, min/max/peak, RMS, DC, zero-crossing frequency, spectral centroid, upper-band energy, voltage-contract compliance, stable buffer identity, reset behavior, and advisory execution time. Generic measurements detect regressions; they do not prove hardware fidelity or perceptual quality.

Run the baseline:

```bash
npm run audit:dsp
npm run audit:dsp -- --matrix --strict-voltage
npm run audit:dsp -- --module vcf --json
```

## Baseline Result

- All 62 modules instantiated and processed without exceptions.
- All captured samples were finite at every sample rate and block size.
- All modules retained stable input and output buffer identities.
- Deterministic MIDI and action scenarios now exercise event-driven modules instead of accepting silence as a pass.
- All 62 modules now have focused DSP coverage; MIDI timing/allocation and recorder/WAV behavior have dedicated tests.
- The strict matrix reports zero voltage-contract violations.
- The Node timing column is diagnostic only. It includes stimulus/capture overhead and is not a real-time AudioWorklet benchmark.

## Remediation Completed

### Drum noise, DC offset and looper transport (2026-11-27)

At four hits per second, SNARE averaged −0.205 V and HAT −0.498 V before repair. Their unbounded noise generators overflowed and their filters passed the resulting offset. With 32-bit wrap and corrected filters, the means were −0.00035 V and +0.00004 V. The old signals stayed within the ±5 V rails, so range and peak tests passed. The new regressions check repeated hits, filter response and the mean of the output. [SNARE tests](../tests/dsp/snare.test.js) · [HAT tests](../tests/dsp/hat.test.js)

GRANULITA now removes steady voltage before recording grains. The dry path remains available at Blend settings below full wet. RESBANK Modal gives each harmonic a bounded strike and rejects constant external excitation. A single default strike previously put 99.85% of the first second at or above 4.99 V magnitude. The corrected strike peaked at 2.50 V. ENSEMBLE now keeps the silent part of each Pulsar cycle silent through its Chebyshev shaper. CRUSH rounds positive and negative half-steps symmetrically. [GRANULITA tests](../tests/dsp/granulita.test.js) · [RESBANK tests](../tests/dsp/resbank.test.js) · [ENSEMBLE tests](../tests/dsp/ensemble-vco.test.js) · [CRUSH tests](../tests/dsp/crush.test.js)

LOOP's clock inputs update the live Record and Reverse state independently of saved control values. The Chromium regression watches Record turn on and off, then completes a WebMCP measurement and a timed control sweep from the same starting revision. [Browser regression](../tests/e2e/audio-analysis.spec.js)

Matched 24-second renders of all 33 public patches used their saved controls, a fixed random seed and the compiled worklet at 48 kHz. Sixteen used the affected drums. The largest four-second mean at OUT fell from 1.69% to 0.17% of full scale in Stop-Time Phonk and from 1.65% to 0.18% in Doppelgänger Acid. Salt Horizon had the largest change in overall RMS level, down 1.89 dB with its corrected modal strums. Night Freight was down 0.45 dB. These measurements describe the rendered excerpts. [Public patch library](https://eurorackjs.orderandchaos.xyz/patches)

### Gate Seq driving Performance Mutes (2026-11-25)

Two consecutive 100% gates at ÷32 with a 100 ms clock now hold 10 V for the full 6.4 s section. At ×1, clock edges at 0, 100 and 210 ms keep the tie high until the rest at 210 ms. Short gates and ratchets still use timed pulse widths. A separate Mutes regression routes +5 V into a latched channel with its mute gate already high after reset. Its first sample is now 0 V, down from 4.9913 V at 48 kHz. A new manual Hold still opens with the 3 ms attack. [Gate Seq timing tests](../tests/dsp/gate-seq.test.js) · [Mutes reset tests](../tests/dsp/mutes.test.js) · [Stereo browser regression](../tests/e2e/composition-modules.spec.js)

### Composition and arrangement modules (2026-11-25)

All five factory demos produced stereo output at 48 kHz in Chromium. The programmed Gate Seq matrix reached 10 V on all four outputs. Fold Percussion's control-extreme renders peaked below 5 V. DJ Filter passed dry samples exactly at center and when starting in bypass. Performance Mutes started closed channels at zero and reached silence on both sides of the running demo. The rack-wide strict voltage audit covered 83 modules at three rates and two block sizes. [Gate Sequencer](modules/gate-seq.md) · [Fold Percussion](modules/fold-perc.md) · [Stereo DJ Filter](modules/dj-filter.md) · [Performance Mutes](modules/mutes.md)

The Slice Sampler browser test imported a 320 Hz WAV, recorded it to the other player, stopped audio, and imported a 640 Hz replacement into the first player. After restart the measured outputs were 640 Hz left and 320 Hz right. The host tests also exercise patch replacement and a final recording commit between display updates. [Slice Sampler](modules/slice-sampler.md) · [Chromium tests](../tests/e2e/composition-modules.spec.js) · [Runtime lifecycle tests](../tests/app/sampler-runtime.test.js)

### Octo Send and Receive (2026-11-25)

The eight-lane snake resolves each numbered path to its original source before the worklet computes feedback delays. A direct-wired oscillator and clocked kick matched the same mix routed through Octo across all 96,000 frames in a 48 kHz Chromium capture. Each endpoint passed the six-configuration strict-voltage audit. The graph tests also cover crossed lanes, parallel receivers, silent jacks overriding a normal, and feedback sharing a trunk with an independent signal. [Send research](modules/octo-send.md) · [Receive research](modules/octo-receive.md) · [Routing tests](../tests/audio/octo-graph.test.js)

### LOGIC and MULT input normals (2026-11-25)

The worklet delivered cable changes through two hooks. LOGIC and MULT listened
for a different hook, so their patched OR and IN 2 jacks always followed their
normals. Both modules now use the worklet hooks. Render tests cover initial
connections, a 0 V override, unplugging and reconnecting. The same tests
confirmed the existing behavior of all three right-side CMP2 inputs.
[Worklet routing tests](../tests/audio/worklet-processor.test.js)

A 32-second stereo Chromium render of a score using only LOGIC's AND inputs
matched the previous build sample for sample. Moving its ten OR operators to
the OR jacks produced the same render with the fix. For older patches that
relied on a cable being ignored, unplugging the affected jack selects its
normal again.

### CV and gate to external MIDI (2026-11-22)

MIDI OUT samples pitch and velocity at the gate rise and releases the original note and channel at the fall. The focused tests cover multiple edges within a block and edits during held notes. The strict matrix completed 18 scenarios across six sample-rate/block-size combinations with stable buffers and zero voltage flags. The converter produces MIDI events, so the focused edge and browser tests measure its output. [MIDI OUT design and references](modules/midi-out.md)

### Rack control verification (2026-11-18)

- The panel-to-worklet test operates 370 declared controls across 75 modules.
  The strict voltage matrix covered 4,878 scenarios across 450 module and
  configuration combinations with zero voltage violations.
- A Chromium capture at OUT measures the pitches 0, 4 and 7 semitones with
  ARP Oct at one. Selecting two adds 12, 16 and 19. All 13 chords also have
  worklet-compatible DSP fixtures for the second pass.
- Granulita Direction and Hit and the COMP sidechain filter now expose all
  three declared positions. SCOPE aligns both traces to the selected CH1
  crossing. Ensemble's scale-edit buttons update the saved notes and the
  running oscillator on the same rising transition.
- The spectrogram Time knob now changes the displayed and exported history.
  Its 300 columns span 30 seconds at each supported sample rate, and the
  two-second setting displays the most recent 20 snapshots.
- The worklet preserves a momentary press and release delivered in the same
  audio block. A CV Recorder test sends two rapid Record presses and observes
  the recorder arm and cancel in sequence.
- The shared verification commands and proof boundaries are in
  [Rack laws](../laws/README.md).

### Signal And Voltage Contracts

| Modules | Resolution |
|---|---|
| `midi-cv`, `midi-4`, `midi-cc`, `midi-drum` | Pitch ranges now cover all supported note/transpose/bend controls; velocity, modulation, and CC outputs explicitly declare 0-10 V. |
| `envf`, `func`, `comp`, `rnd` | Unipolar CV outputs explicitly declare 0-10 V. |
| `quant`, `arp` | Pitch outputs declare their theoretical control/input extrema without clamping valid pitch. |
| `mix`, `matrix` | DC sums remain linear below 9.6 V and smoothly approach explicit ±10 V rails under overload. |

### Audio Rails And Stability

| Modules | Resolution |
|---|---|
| `vco` | Frequency requests are capped at 45% of sample rate before PolyBLEP and outputs use ±5 V soft rails. Extreme pitch/FM tests pass at 44.1, 48, and 96 kHz. |
| `vcf` | LP/BP/HP outputs smoothly approach ±5 V; resonant, audio-rate-modulated long runs remain finite and bounded. |
| `dly`, `phaser`, `flanger` | Output and feedback/write state use ±5 V soft rails; 500-block extreme-feedback tests remain finite and bounded. |
| `verb` | Stereo normalization follows cable state instead of signal amplitude, preventing zero-crossing channel splices; the output uses a continuous ±5 V soft rail. |
| `cmp2`, `comp` | Right-side signal/CV and sidechain normals follow cable lifecycle state, so patched silence and bipolar zero crossings cannot change routing semantics. |
| `granulita` | Continuous FRZ/SYNC scheduling, distinct trigger-only mode, cable-state stereo normalization, continuous rails, corrected chord/Voice mapping, and allocation-free grain counting. |
| `dly` | Official full-range 0-5 V modulation restored, feedback damping made sample-rate invariant, and soft-rail/reset behavior covered. |
| `tape` | Time changes slew, head layouts crossfade, taps retain exact timing, and CV ranges are explicit; full timing/tone strict matrix passes. |
| `chorus`, `phaser`, `flanger` | One-cable stereo operation now uses cable-state In R normalization; connected silence is preserved, disconnect restores the normal, and reset/rails are covered. |
| `crush` | Stereo normal follows cable state, over-range output uses a continuous rail, and bit-depth/sample-hold endpoints are characterized. |
| `loop` | Practical loops receive endpoint fades, record-stop/Clear transitions are de-clicked, and reset preserves loop state while clearing I/O. |
| `resbank` | Audio/Strum normals use cable state, so connected silence cannot invoke internal excitation or unintended auto-strums. |
| `vcf` | Maximum resonance receives a one-shot deterministic seed so documented self-oscillation can start; CV and slew-reset contracts are explicit. |
| `ring` | Four-quadrant voltage scaling is locked, over-range multiplication uses a continuous rail, and sum-frequency Nyquist limits are documented. |
| `fold` | First-order antiderivative antialiasing reduces reflected-harmonic power by 8.26 dB. The 18 Hz output coupling stage holds a biased silent input at 0 V and retains the ±5 V rails. In two Copper Act V settings the mean at OUT fell from about ±0.24 to within 0.001 full scale. [Patch comparisons and measurements](modules/fold.md#public-patch-impact) |
| `lpg` | VCA/Combo/LP changes now crossfade over 4 ms, reducing the measured mode-boundary jump from 1.997 V to 0.171 V; CV contracts and complete reset behavior are explicit. |
| `formant` | Drive/Mix changes now slew over 5 ms and reset covers every CV buffer; the measured dry-to-wet boundary falls from 2.841 V to 0.040 V. |
| `pluck` | Excitation, damping, DC blocking, and idle detection now preserve physical time across sample rates; the 96/44.1 kHz brightness ratio falls from 2.043x to 1.206x. |
| `vco` | Input normals/reset and the 1 V Sync threshold are enforced; coherent saw testing measures PolyBLEP reflected-harmonic power 13.71 dB below the equivalent naive oscillator. |
| `wavetable` | Bank and safe mip-replica crossfades reduce measured boundary jumps from 4.103 V to 0.182 V and 1.683 V to 0.0024 V; coherent reflected bins remain below -100 dB. |
| `complex-vco` | Smooth Nyquist partial fades reduce the 13th-harmonic boundary from 0.1736 V to 0.000046 V; the bandlimited triangle core cuts measured reflected power by 62.24 dB. |
| `ensemble-vco` | Root/Pitch/Scale/Spread/Balance now process per sample, UI Freeze reaches worklet DSP, and Cross-FM uses a stable previous-sample snapshot; the 44-scenario matrix remains below 0.872 ms in the Node diagnostic. |
| `pwm` | Full-scale CV now spans the documented threshold range; sub-sample crossing integration reduces measured reflected comparator-edge power by 4.93 dB while retaining exact settled +/-5 V levels. |
| `atten` | The utility adaptation now explicitly uses 0V input normals with dedicated bipolar offsets, rejects non-finite controls/samples, and restores stable buffers plus the zero-voltage LED state on reset. |
| `vca` | DSP and panel defaults now agree; 5V-normalled CV starts fully open without an unintended fade, while real CV transitions retain 3ms smoothing and reset restores every stable buffer/filter state. |
| `slew` | The 0ms endpoint is now exact bypass, positive RC timing is verified invariant at 44.1/48/96 kHz, and bipolar CV plus stable reset/finite behavior are explicit. |
| `mix` | Four 5ms level slews reduce a 5V manual-gain boundary from a full 5V step to about 0.023V at 44.1 kHz; initial renders remain direct and DC sums retain continuous +/-10V rails. |
| `matrix` | All sixteen effective routes now slew over 5ms, covering knob and polarity-mode transitions; every cell has focused coverage and four DC sums retain continuous +/-10V rails. |
| `joystick` | Reset wins trigger coincidence, range switching slews its 5V offset over 5ms, non-finite polar CV is neutralized, and gesture playback no longer allocates per-sample result objects. |
| `sh` | The hidden 0-0.5ms slew dead zone is removed, bypass now tracks filter state to prevent reverse transients, and 50ms timing is invariant at all supported sample rates. |
| `quant` | Nearest-note search now crosses negative octave boundaries correctly, note changes emit a real 8ms pulse instead of one sample, and panel/worklet defaults agree. |
| `seq` | The four documented repeat/pendulum modes now use their real repeat patterns, Reset wins Clock coincidence, and block processing no longer allocates step/gate arrays. |
| `seq-switch` | Its 1ms crossfade bounds a measured +5V/-5V source transition to 1V per sample at 10 kHz; steps, port rails, and complete stable reset are explicit. |
| `euclid` | The former four-block (~46ms) trigger is now exact 8ms, Length/Hits CV runs per sample, Reset wins Clock, and hit calculation no longer allocates a pattern each block. |
| `turing` | Scale now affects held DAC voltage immediately, DSP/panel length defaults agree, and register stepping removes per-edge object allocation plus obsolete disconnect cleanup. |
| `clk` | Pause now closes an in-progress pulse immediately, while a separate 50ms visual hold preserves LED visibility without changing the electrical clock width. |
| `div` | Multiplied clocks now use safe exact subdivisions, expire naturally after the last measured period, separate electrical/LED timing, and follow stable input/reset/voltage contracts without obsolete disconnect hooks. |
| `swing` | Non-finite timing controls can no longer strand immortal pending events; causal delayed pulses drain after disconnect, and explicit clock/CV rails plus full stable reset are enforced. |
| `burst` | Finite fallbacks prevent malformed CV/time/distribution values from creating immortal burst deadlines; all trigger/CV rails and complete stable reset are now explicit. |
| `gate-delay` | Exact monostable timing is preserved while independent 50ms LED holds make sub-block gates visible; finite input/timing recovery and stable reset are covered. |
| `lfo` | Rate/Wave CV and Reset now run sample-exactly, maximum Wave reaches the fourth shapes instead of wrapping to sine, and DSP/UI defaults plus finite/reset contracts agree. |
| `quad-lfo` | Exact quadrature and sample-level CV/Reset/Hold timing are locked; finite range/FM guards, explicit bipolar rails, and complete stable reset prevent phase poisoning. |
| `rnd` | A connected external Clock now truly suppresses the internal clock and makes Rate a gate probability; Amp is continuous and Smooth uses sample-rate-invariant 250-5ms timing. |
| `envf` | Exact threshold polarity and 1ms/10ms fast timing are locked across sample rates; finite guards prevent envelope poisoning and reset restores the 0V/10V complementary pair. |
| `func` | In cable state now owns slew mode even at 0V, Fall retriggers no longer discontinuously restart, and EOR/EOC pulses are exact 5ms rather than one sample long. |
| `adsr` | The 5.5V RC attack now crosses 5V at its selected time, EOC is an exact 5ms/10V trigger, and Gate/Retrig coincidence plus all CV/rail/reset contracts are explicit. |
| `ochd` | Corrected triangle traversal restores 160Hz, the bottom no-CV endpoint is 25 minutes rather than ~28 hours/stalled, and the missing bipolar Rate CV attenuverter is implemented. |
| `nse` | Downsample hold time is now sample-rate invariant, VCA retriggers retain envelope continuity, stale mode state is cleared, and DSP/UI defaults plus trigger/rail/reset contracts agree. |
| `db` | VU now reaches 99% in 300ms, peak falls 20dB in 1.5s, and Combined mode finally displays raw transients over VU bars while preserving finite stereo passthrough. |

### MIDI, Recording, And Analysis

- MIDI note and clock events carry AudioContext timestamps and sample offsets, remain visible to every MIDI module in a block, and never use browser globals from DSP.
- Recorder storage uses one-second chunks and exact sample counts instead of one allocation per render quantum; WAV tests cover padded final chunks.
- `spectrum` and `spectrogram` share a preallocated Hann-window real FFT calibrated so a coherent-bin 5 V peak sine is 0 dBFS.
- `--strict-voltage` turns audit voltage flags into failures, and CI coverage runs every control scenario through the supported matrix.

### P2: Verify Spectral And Modulation Quality

| Area | Modules | Next experiment |
|---|---|---|
| Discontinuous oscillators | complete | `vco`, `wavetable`, `complex-vco`, and `pwm` now have coherent alias/transition comparisons; `ensemble-vco` deep digital shaping is characterized as intentional broadband behavior. |
| Nonlinear voices/processors | `ring`, `kick`, `snare`, `hat` | Contract audits are complete, including percussion rail/finite/reset hardening and deterministic noise. Continue level sweeps, DC checks, and oversampling comparisons where nonlinear aliasing is measurable. (`fold`, `lpg`, `formant`, and `pluck` already have individual quality comparisons.) |
| Filters | `vcf`, `lpg`, `formant` | Cutoff tracking, resonance stability, modulation sidebands, and sample-rate invariance. |
| Delay modulation | `dly`, `tape`, `chorus`, `phaser`, `flanger`, `loop`, `granulita` | Interpolation sidebands, zipper/click tests, feedback decay, stereo correlation, and long-run bounds. |
| Envelopes/control | `lfo`, `quad-lfo`, `ochd`, `adsr`, `func`, `slew`, `envf`, `rnd`, `sh` | Time-constant accuracy, block-boundary continuity, trigger latency, and rate invariance. |

### Analyzer DSP

The shared FFT and calibrated-bin tests are complete. `scope` and `plot` retain
exact trigger, frequency, peak, RMS, and DC fixtures; all analyzers remain
sample-identical passthroughs for valid signals and contain invalid graph values
before telemetry. Spectrum peak release is now expressed in dB/second and is
render-quantum invariant.

### Worklet Performance

Opt-in AudioWorklet profiling now reports bounded block and per-module p50/p95/p99 timing plus p99 deadline utilization. Chromium exercises the real reporting path. Values remain diagnostic rather than machine-dependent CI thresholds; investigate a single-module p95 above 50% or representative-patch p99 above 75%.

## Module Index

All listed modules pass the finite/stable-buffer baseline and strict voltage matrix. Remaining P2 work is sound-quality characterization, not a known contract defect.

| Area | Modules and status |
|---|---|
| MIDI | `midi-cv`, `midi-4`, `midi-cc`, `midi-clk`, `midi-drum` baseline |
| Clock | `clk`, `div`, `swing`, `burst` baseline |
| Modulation | `lfo`, `quad-lfo`, `adsr`, `slew`, `ochd`, `rnd`, `func`, `envf` baseline |
| Sources/voices | `nse`, `vco`, `wavetable`, `pluck`, `kick`, `snare`, `hat`, `fold-perc`, `slice-sampler` baseline |
| Sequencing/pitch | `sh`, `quant`, `arp`, `seq`, `seq-switch`, `euclid`, `turing`, `gate-seq` baseline |
| Filters/nonlinear | `vcf`, `lpg`, `formant`, `fold`, `ring`, `dj-filter` baseline |
| Utilities | `logic`, `mult`, `octo-send`, `octo-receive`, `matrix`, `mix`, `joystick`, `vca`, `atten`, `db`, `pwm`, `cmp2`, `comp`, `mutes` baseline |
| Effects | `dly`, `phaser`, `flanger`, `tape`, `verb`, `chorus`, `crush`, `loop`, `granulita` baseline |
| Analysis/recording | `scope`, `spectrum`, `plot`, `spectrogram`, `rec` baseline |
| Output | `out` baseline |

## Contentious Decisions

### Voltage Declarations Versus Clamping

Do not solve every mismatch with a clamp. Pitch CV must preserve pitch range, and unipolar modulation should declare 0-10 V. Summing and resonant audio are different: they need an explicit product decision about headroom and overload character. The preferred default is soft, documented rail behavior for audio and explicit wider declarations only where downstream modules are designed to accept them.

### Fidelity Versus Utility Adaptation

Some modules emulate named hardware; others are utilities inspired by a class of devices. Research files must label the model as faithful emulation, inspired approximation, or utility adaptation. Tests should enforce the stated target, not undocumented assumptions about the source hardware.

### Shared DSP Extraction

The optional library now covers phase wrapping, PolyBLEP, linear/circular interpolation, slew, voltage limiting, and calibrated FFT analysis. Equivalent phase and circular-reader implementations were migrated behind focused utility and module tests. Modules continue to own state, saturation, timing, waveform, and reset policy; extract further primitives only after equivalence tests exist.

The existing utility layer was reviewed at the same boundary. Math helpers now reject inverted or invalid exponential ranges, slew construction and runtime updates share one validated time contract, FFT calibration and buffer arguments validate explicitly, nested paths are anchored and block prototype keys, typed-buffer copies require equal lengths, and color adjustment rejects malformed input. The looper retains its local interpolator because its active circular length changes at runtime; clock phase wrapping remains local because wrapping also defines pulse-edge state.

### Performance Gates

Do not turn the Node microbenchmark into a CI failure threshold. Browser scheduling, JIT warm-up, telemetry transfer, and graph size determine real-time safety. Use deterministic Node timing to spot regressions, then confirm them in an AudioWorklet benchmark.

## Acceptance Gates For Follow-Up Work

1. Update the relevant `research/modules/{id}.md` with the chosen behavior and source evidence.
2. Add or tighten focused tests before changing DSP.
3. Run `npm run audit:dsp -- --module {id} --matrix` and the focused tests.
4. For contract changes, run module-contract and factory-patch validation.
5. For audio changes, include objective before/after measurements and a listening protocol.
6. Run the full test suite before merge.

## Primary References Refreshed

- [MIDI 1.0 Core Specifications](https://midi.org/midi-1-0-core-specifications) - MIDI Association, accessed 2026-07-11.
- [Compare 2 product page and manual link](https://joranalogue.com/products/compare-2) - Joranalogue Audio Design, accessed 2026-07-11.
- [Loop](https://www.twohp.com/modules/loop) - 2hp, accessed 2026-07-11.
- [MATHS manual](https://www.makenoisemusic.com/wp-content/uploads/2024/03/MATHSmanual2013.pdf) - Make Noise, accessed 2026-07-11.
- [Web Audio API: AnalyserNode](https://www.w3.org/TR/webaudio-1.0/#the-analysernode-interface) - W3C Recommendation, accessed 2026-07-11.
- [Antialiasing Oscillators in Subtractive Synthesis](https://ieeexplore.ieee.org/document/4117934) - Välimäki and Huovilainen, IEEE Signal Processing Magazine, 2007.
- [Antiderivative Antialiasing for Memoryless Nonlinearities](https://www.pure.ed.ac.uk/ws/portalfiles/portal/34115216/bilbao_pdf.pdf) - Bilbao, Werner, Smith, and Abel, IEEE Signal Processing Letters, 2017.
- [The Art of VA Filter Design](https://www.native-instruments.com/fileadmin/ni_media/downloads/pdf/VAFilterDesign_2.1.0.pdf) - Vadim Zavalishin.
- [Effect Design, Part 1 and 2](https://ccrma.stanford.edu/~dattorro/) - Jon Dattorro.
