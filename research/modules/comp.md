# Compressor/Limiter (comp)

## Hardware Reference
- **Working model**: App-adapted stereo-linked feed-forward compressor/limiter for dynamics control, sidechain pumping, and output protection.
- **Primary Eurorack references**: Cosmotronic Messor and WMD MSCL.
- **Context reference**: Intellijel Jellysquasher for analog-color compressor context; RaneNote 155 for general dynamics processor terminology and applications.
- **Review/demo references**: Official Cosmotronic Messor stereo compressor demo and official WMD MSCL features/controls video. ModularGrid pages provide community/practical cross-checks for Messor and MSCL specs and usage language.
- **DSP references**: Giannoulis/Massberg/Reiss AES compressor tutorial, W3C Web Audio `DynamicsCompressorNode`, JUCE `dsp::Compressor`, and recent DAFx 2026 compressor-model evaluation work.

## Specifications

### Source-Derived Behavior
- Cosmotronic describes Messor as a VCA-based feed-forward stereo compressor with a low-noise signal path, an internal sidechain, switchable high-pass/low-pass sidechain filtering, a precision envelope follower, attack, release, threshold, ratio, makeup gain, ratio settings beyond limiting into over-compression, CV inputs for attack, release, sidechain filter cutoff, and gain CV that can act as a stereo VCA when the gain knob is down.
- ModularGrid's manufacturer-approved Messor listing adds practical behavior language: squashing drums, sidechaining kicks, sculpting transients, glueing a mix, exposing the gain-reduction envelope as an output, bypass switching, warm mode, external sidechain insertion, and analog tube-simulation color.
- WMD describes MSCL as a 4 HP stereo analog bus compressor inspired by dbx "Over Easy" behavior. It has attack and release knobs, output gain, a combined compression knob that decreases threshold while increasing makeup gain and ratio, a sidechain input for ducking, threshold ranges for different signal amplitudes, and a limit switch that makes it operate more like a peak limiter.
- The WMD product text gives concrete ranges useful for app translation: ratio from 1.25:1 to infinity:1, attack response from 0.15 ms/dB to 0.1 s/dB, release response from 0.6 ms/dB to 4 s/dB, output gain up to +/-35 dB, threshold ranges of +5 dBu, -4 dBu, and -15 dBu, and limit-switch makeup caps.
- Intellijel describes Jellysquasher as an analog compressor designed to color and transform audio, using an RMS detector, tube/tape emulator circuits, and transformer coloration. This supports documenting color/compression as a known Eurorack workflow, but not as a required first implementation.
- Rane's dynamics processor note defines the common architecture as a gain-control element in the signal path plus a sidechain with detector and gain computer, and explains threshold, ratio, attack, release, makeup gain, sidechain/key inputs, stereo linking, soft knee, and frequency-sensitive sidechain filtering.

### App Panel Contract
- **Module ID**: `comp`
- **Name**: `COMP`
- **Category**: `utility`
- **Suggested width**: 8 HP.
- **Knobs**:
  - `threshold`: compression threshold. UI 0..1 maps to -36 dB to 0 dB relative to 5 V peak full-scale. Default -12 dB.
  - `ratio`: compression ratio. UI 0..1 maps exponentially from 1:1 to 20:1; `limit` mode forces at least 20:1. Default about 4:1.
  - `attack`: gain-reduction attack time. UI 0..1 maps exponentially from 0.1 ms to 100 ms. Default about 10 ms.
  - `release`: gain-recovery release time. UI 0..1 maps exponentially from 10 ms to 4000 ms. Default about 250 ms.
  - `makeup`: output makeup gain. UI 0..1 maps from -12 dB to +18 dB. Default 0 dB.
  - `sideFilter`: sidechain filter cutoff. UI 0..1 maps exponentially from 20 Hz to 8 kHz. Default about 120 Hz.
  - `mix`: dry/wet blend for parallel compression. 0 = dry, 1 = fully processed. Default 1.
- **Switches**:
  - `mode`: `Comp` / `Limit`. Limit mode uses peak detection, minimum 20:1 ratio, faster attack cap, and the same final +/-5 V ceiling.
  - `detector`: `RMS` / `Peak`. RMS is smoother for bus compression; peak is better for protection and snappy ducking.
  - `filterMode`: `Off` / `HP` / `LP`. High-pass reduces kick/bass sensitivity for glue; low-pass can make bass/kick drive pumping.
  - `bypass`: `On` / `Byp`. Bypass passes dry input to output while still updating input meters is optional; first implementation may bypass DSP and LEDs except output level.
- **Inputs**:
  - `inL`, `inR`: stereo audio inputs, type `audio`.
  - `sidechain`: external key/sidechain audio input, type `audio`.
  - `thresholdCV`: threshold modulation input, type `cv`.
  - `attackCV`: attack modulation input, type `cv`.
  - `releaseCV`: release modulation input, type `cv`.
  - `makeupCV`: makeup gain modulation input, type `cv`.
  - `filterCV`: sidechain filter cutoff modulation input, type `cv`.
- **Outputs**:
  - `outL`, `outR`: processed stereo audio outputs, type `audio`.
  - `env`: sidechain envelope follower output, type `cv`.
  - `gr`: gain-reduction amount output, type `cv`.
- **LEDs**:
  - `level`: output peak level, normalized so 5 V peak is full brightness.
  - `gainReduction`: gain-reduction meter, 0 = no reduction, 1 = 30 dB or more reduction.
  - `limit`: lights when limit mode or final ceiling clamps output.
- **Normalization**:
  - Unpatched `inL` and `inR` read 0 V.
  - If `inR` is unpatched and `inL` is patched, process mono-to-dual by using `inL` for both channels. This mirrors common stereo utility expectations and makes one-cable use practical.
  - If `sidechain` is unpatched, derive the detector from linked program input using the higher linked level of L/R.
  - Unpatched CV inputs are 0 V offsets.
- **Not included in first pass**:
  - Analog transformer/tube/tape color circuits from Jellysquasher or Messor warm mode.
  - Full multiband compression.
  - True lookahead limiting with delay compensation.
  - Hardware-calibrated dBu thresholds.

## Voltage Contract
- Audio inputs expect the app's normal +/-5 V audio range and should tolerate moderate over-range without NaN or Infinity. Detector math clamps absolute level to a small positive floor before converting to dB.
- Audio outputs are protected to +/-5 V. Compressor makeup can drive the signal into the final limiter; clipping/limiting updates the `limit` LED.
- Threshold uses dB relative to 5 V peak full-scale, not hardware dBu. `threshold = -12 dB` means compression begins when the detector level is about 1.25 V peak-equivalent.
- `thresholdCV` is bipolar: 1 V raises threshold by 6 dB, -1 V lowers it by 6 dB, clamped to -48 dB..+6 dB.
- `attackCV` and `releaseCV` shift the normalized knob position before log mapping. 5 V shifts by +0.5; -5 V shifts by -0.5; clamp to 0..1. Higher values mean slower times.
- `makeupCV` is bipolar: 1 V adds 6 dB makeup, -1 V subtracts 6 dB, clamped to -24 dB..+24 dB.
- `filterCV` is musical/octave-style: 1 V doubles cutoff and -1 V halves it, clamped to 20 Hz..8 kHz.
- `env` outputs 0..10 V. 10 V represents detector level at or above 5 V peak-equivalent.
- `gr` outputs 0..10 V. 10 V represents 30 dB or more of gain reduction.
- No gate, trigger, clock, reset, or pitch-CV behavior is present.

## DSP Implementation

### Algorithm Overview
Use a clean digital feed-forward compressor with stereo-linked gain reduction:

1. Read `inL` and `inR`; if right is unpatched, use left for the right processing path.
2. Select detector source:
   - external `sidechain` when patched;
   - otherwise linked program detector using the max of L/R detector magnitudes.
3. Apply optional sidechain filter:
   - `Off`: detector unchanged;
   - `HP`: one-pole high-pass at `sideFilter` cutoff;
   - `LP`: one-pole low-pass at `sideFilter` cutoff.
4. Calculate detector level:
   - `Peak`: absolute value.
   - `RMS`: one-pole smoothed square mean followed by square root.
5. Convert detector level to dB relative to 5 V peak full-scale: `levelDb = 20 * log10(level / 5)`.
6. Apply static compression curve:
   - Below threshold: 0 dB gain reduction.
   - Above threshold: `reductionDb = overDb * (1 - 1 / ratio)`.
   - Soft-knee width: fixed 6 dB in compressor mode; 0 dB hard knee in limiter mode.
7. Smooth gain reduction in the dB domain with attack/release coefficients. When target reduction is greater than current reduction, use attack; when target reduction falls, use release.
8. Convert smoothed reduction and makeup to linear gain and apply the same gain to L/R to preserve stereo image.
9. Blend processed and dry signals with `mix`.
10. Apply final +/-5 V ceiling. Limit mode should use a hard ceiling; compressor mode may use a short soft-clip transition into the same ceiling.
11. Emit `env`, `gr`, and LED states once per buffer with short decay/hold so meters are readable.

### DSP Trade-Offs
- **Feed-forward, not feedback**: Chosen because Giannoulis/Massberg/Reiss recommend feed-forward designs as stable and predictable. Messor also describes feed-forward hardware behavior.
- **Clean utility first**: Messor and Jellysquasher include analog color options. The first app module should prioritize predictable bus compression and patch safety. Saturation can become a later optional `warm` switch once the core contract is covered by tests.
- **No lookahead initially**: Lookahead improves peak catching but adds latency and extra buffering. For eurorack-js, zero-added-latency patching is more important; final output limiting protects the rack.
- **Stereo-linked gain reduction**: Stereo linking avoids image shifts and follows bus-compressor practice. Separate dual-mono compression can be a future switch if needed.
- **dB-relative voltage mapping**: Hardware sources use dBu and analog headroom. The app uses 5 V peak as the audio reference so test expectations remain deterministic.
- **CV modulation is parameter-offset based**: This keeps CV predictable, avoids zipper noise by smoothing time/gain targets, and maps well to existing eurorack-js CV conventions.

### Observed Behavior From Reviews/Demos
- Messor's official page and ModularGrid listing frame the module around drum squashing, kick sidechain pumping, transient sculpting, mix glue, envelope output patching, and optional warm analog compression.
- The official Cosmotronic video is titled "Cosmotronic Messor - stereo compressor demo"; source metadata confirms it is a manufacturer demo focused on stereo compressor behavior, but the fetched metadata does not expose detailed patch settings.
- WMD's official page and ModularGrid listing frame MSCL as a compact master-bus compressor with easy controls, sidechain ducking, and a limiter-oriented mode for peaks.
- The official WMD video is titled "WMD MSCL - Features and Controls"; source metadata confirms a manufacturer walkthrough. The product text provides the more reliable control ranges.
- ModularGrid ratings/rack counts show both Messor and MSCL are established Eurorack compressor references, but community ratings are secondary evidence only and should not override manufacturer specs.

### Source Quality Notes
- Manufacturer product pages and manuals win for panel contract, control names, and electrical/mechanical facts.
- ModularGrid is useful for cross-checking HP, tags, panel imagery, rack adoption, and concise feature summaries. It can contain user edits, except Messor's listing is marked manufacturer-approved.
- Official YouTube oEmbed metadata identifies demos and channels, but does not provide enough detail for exact sonic settings. Do not infer exact attack/release behavior from video titles.
- RaneNote 155 is a general pro-audio reference, not Eurorack-specific. Use it for terminology and compressor topology, not app voltage ranges.
- AES/W3C/JUCE sources are stronger for digital algorithm design than hardware pages. The AES paper is the main DSP reference for feed-forward architecture, soft-knee/gain-computer choices, and evaluation language.
- The 2026 arXiv/DAFx paper is useful for validation thinking: gain-reduction/control-voltage trajectories are meaningful compressor-model targets. It is not necessary for first-pass DSP implementation.

### Assumptions and Contradictions
- Messor documents attack/release/filter/gain CV but does not publish exact voltage scaling on the fetched product page. The app scales CV in simple musical offsets and documents those assumptions.
- WMD gives dBu threshold ranges and ms-per-dB attack/release rates; Messor's fetched page gives control names but not exact ranges. The app uses dB relative to 5 V full-scale and conventional time-constant mapping.
- WMD combines threshold, ratio, and makeup into one `Comp` knob, while Messor exposes familiar individual controls. The app follows the individual-control model because it is easier to test and more useful as a general utility.
- Messor ratio can go beyond limiting into over-compression. The first app pass caps ratio at 20:1/infinity-equivalent behavior to avoid unstable or inverted dynamics.
- Hardware compressors may pass or generate signals above +/-5 V. The app constrains output to +/-5 V because output protection is part of the queue goal and aligns with eurorack-js audio standards.
- Bypass switching in analog hardware can be hard-switched. The app may crossfade bypass internally to avoid clicks; this is an implementation detail as long as bypass reaches the dry signal quickly and deterministically.

## Test Targets
- Initialization creates default params, own input buffers, output buffers, `env`/`gr` CV buffers, and LED state.
- With no input, outputs are silent, `env` and `gr` are 0 V, LEDs decay to 0, and all buffers remain finite.
- With below-threshold +/-5 V-scaled test signals, output matches input apart from makeup/mix and final ceiling.
- Threshold knob and `thresholdCV` lower/raise the point where gain reduction begins.
- Ratio knob changes above-threshold slope; 1:1 produces no gain reduction and high ratio approaches limiting.
- Attack knob/CV changes how quickly gain reduction rises after a level step.
- Release knob/CV changes how quickly gain reduction recovers after a level drop.
- Makeup knob/CV changes output level after compression and respects final +/-5 V protection.
- `mix` blends dry and compressed signals without phase inversion or NaN.
- `detector` switch differentiates RMS and peak behavior on transient-rich signals.
- `mode` switch forces limiter-like high-ratio/peak behavior and lights `limit` when the ceiling catches peaks.
- `filterMode` and `sideFilter`/`filterCV` change detector sensitivity to low-frequency and high-frequency sidechain material.
- External `sidechain` input causes ducking of program audio when the sidechain crosses threshold.
- Unpatched sidechain falls back to program-linked detection.
- Mono normalization copies left input behavior to right output when right is unpatched.
- Stereo-linked gain applies equal reduction to both channels even when only one channel triggers the detector.
- `env` output follows detector amplitude in 0..10 V range and `gr` follows reduction amount in 0..10 V range.
- LED meters reflect output level, gain reduction, and limiting.
- `bypass` passes dry input and suppresses gain-reduction output or reduces it to 0 depending on final implementation choice; tests should lock whichever behavior is chosen.
- `reset()` clears envelopes, gain-reduction state, filter state, outputs, CV outputs, and LEDs.
- Audio-path input clearing follows the repo pattern so disconnected inputs return to silence immediately.

## Implementation Plan
- Module ID: `comp`
- Category: `utility`
- Branch/worktree: current isolated workspace `/Users/orderandchaos/code/eurorack-js`; research-only pass, no implementation in this task.
- DSP model: stereo-linked clean digital feed-forward compressor/limiter with optional external sidechain, sidechain HP/LP filter, RMS/peak detection, soft knee in compressor mode, hard/fast limiter mode, dB-domain attack/release smoothing, dry/wet blend, final +/-5 V protection, and CV outputs for detector envelope and gain reduction.
- Params: `threshold`, `ratio`, `attack`, `release`, `makeup`, `sideFilter`, `mix`, `mode`, `detector`, `filterMode`, `bypass`.
- Inputs: `inL`, `inR`, `sidechain`, `thresholdCV`, `attackCV`, `releaseCV`, `makeupCV`, `filterCV`.
- Outputs: `outL`, `outR`, `env`, `gr`.
- LEDs: `level`, `gainReduction`, `limit`.
- Factory patch: add `src/js/config/patches/test-comp.js` during implementation, ideally with a drum/kick or clocked envelope sidechain ducking a sustained VCO/noise/mix signal into `out`; no patch changes in this research-only task.
- Focused tests: `npm test -- tests/dsp/comp.test.js tests/rack/module-contracts.test.js tests/research/module-queue.test.js`
- Full validation command: `npm test`
- Known assumptions: app dBFS reference is 5 V peak; output ceiling is +/-5 V; CV scales are app-defined; no analog warm/color modeling in first pass; no lookahead latency in first pass; stereo-linked behavior only unless a future dual-mono mode is added.
- Shared framework changes required: none expected.

## Potential Improvements
- Add `warm` saturation mode inspired by Messor/Jellysquasher after the clean compressor passes tests.
- Add a lookahead limiter mode if patch latency is acceptable and the engine can tolerate per-module delay.
- Add dual-mono/stereo-link switch for creative stereo movement.
- Add a custom meter UI with gain-reduction and output bargraphs if the declarative LED list is too cramped.
- Add selectable knee width as an advanced control if users need hard-knee transient shaping.

## Sources
- [Cosmotronic Messor official page](https://cosmotronic.nl/modules/messor/) - Cosmotronic, current product page, accessed 2026-07-09, supports: VCA feed-forward stereo compressor, sidechain HP/LP filter, envelope follower, attack/release/threshold/ratio/makeup controls, ratio beyond limiting, CV inputs for attack/release/filter/gain, stereo VCA behavior, demo link, HP/current/depth context.
- [Cosmotronic Messor manual PDF](https://drive.google.com/file/d/1N3yUDQhhb-rLvTK2UfMwucxCgW51emRw/view?usp=drive_link) - Cosmotronic, manual linked from official page, accessed 2026-07-09, supports: primary manual source for Messor; local text extraction unavailable because `pdftotext` is not installed.
- [Cosmotronic Messor on ModularGrid](https://www.modulargrid.net/e/cosmotronic-messor) - ModularGrid, manufacturer-approved module listing, accessed 2026-07-09, supports: 8 HP, depth/current, tags, external sidechain, gain-reduction envelope output, bypass, warm mode, use cases, community/rack context.
- [Cosmotronic Messor - stereo compressor demo](https://www.youtube.com/watch?v=LW0PzIdeU8U) - Cosmotronic, YouTube video metadata via oEmbed, accessed 2026-07-09, supports: official demo source identity and title.
- [WMD MSCL official page](https://wmdevices.com/products/mscl) - WMD, current product page, accessed 2026-07-09, supports: 4 HP stereo analog compressor, dbx Over Easy inspiration, sidechain input, threshold range switch, limit switch, ratio/attack/release/gain ranges, control layout, product video ID.
- [WMD MSCL manual PDF](https://wmdevices.com/cdn/shop/files/MSCL_Manual_v0.2_1.pdf?v=7194095899743142384) - WMD, manual linked from official page, accessed 2026-07-09, supports: primary manual source for MSCL.
- [WMD MSCL on ModularGrid](https://www.modulargrid.net/e/wmd-mscl) - ModularGrid, module database page, accessed 2026-07-09, supports: 4 HP/depth/current cross-check, sidechain ducking, threshold/limit switch behavior, RMS/adaptive detector note, impedance notes, green/red gain-reduction indicator, AC/DC coupling notes, community context.
- [WMD MSCL - Features and Controls](https://www.youtube.com/watch?v=o2F12clNH_E) - WMDevices, YouTube video metadata via oEmbed, accessed 2026-07-09, supports: official features/control demo identity and title.
- [Intellijel Jellysquasher](https://intellijel.com/shop/eurorack/jellysquasher/) - Intellijel Designs, legacy product page, accessed 2026-07-09, supports: colored analog Eurorack compressor context, RMS detector, tube/tape emulator and transformer coloration as intentionally omitted first-pass features.
- [Dynamics Processors - Technology & Applications](https://www.ranecommercial.com/legacy/note155.html) - Rick Jeffs, Scott Holden, Dennis Bohn, RaneNote 155, September 2005, accessed 2026-07-09, supports: dynamics processor topology, sidechain/key input, stereo linking, threshold/ratio/attack/release/makeup definitions, soft-knee and frequency-sensitive sidechain context.
- [Digital Dynamic Range Compressor Design - A Tutorial and Analysis](https://aes.org/publications/elibrary-page/?id=16354) - Dimitrios Giannoulis, Michael Massberg, Joshua D. Reiss, Journal of the Audio Engineering Society 60(6), 2012, accessed 2026-07-09, supports: feed-forward digital compressor recommendation, nonlinear/memory nature, gain-computer/detector design choices, objective compressor-performance framing.
- [Web Audio API 1.1 - DynamicsCompressorNode](https://www.w3.org/TR/webaudio/#DynamicsCompressorNode) - W3C Web Audio Working Group, First Public Working Draft 2024-11-05, accessed 2026-07-09, supports: web-native compressor parameters, `reduction` metering, soft-knee compression curve requirements, internal pre-delay/gain/envelope follower processing model.
- [JUCE dsp::Compressor documentation](https://docs.juce.com/master/classjuce_1_1dsp_1_1Compressor.html) - Raw Material Software/JUCE, accessed 2026-07-09, supports: standard digital compressor API with threshold, ratio, attack, release, reset, and sample/block processing.
- [Evaluating Dynamic Range Compressor Models Using Control-Voltage Measurements](https://arxiv.org/abs/2606.18573) - Benjamin R. Thompson and Michael C. Heilemann, arXiv/accepted to DAFx 2026, submitted 2026-06-17, accessed 2026-07-09, supports: importance of gain-reduction/control-voltage trajectories for compressor model evaluation and test target thinking.

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `env` (cv) measured 0.00..10.00 V against -5..5 V; `gr` (cv) measured 0.00..10.00 V against -5..5 V
- **After remediation**: Envelope and gain-reduction outputs now declare 0..10 V; strict matrix passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/comp.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30)

- **Defect found**: mono-to-stereo and program-to-sidechain normalization were
  inferred by scanning buffers for nonzero samples. A connected silent right
  channel was duplicated from the left, and a connected silent sidechain fell
  back to the program detector. Bipolar signals could therefore change routing
  semantics at silence or zero crossings.
- **Remediation**: `inR` and `sidechain` now use AudioWorklet connection
  lifecycle state. A connected port remains authoritative at every sample
  value; disconnecting it restores the documented normalization.
- **Focused coverage and characterization**: `tests/dsp/comp.test.js` covers
  threshold, ratio, attack/release steps, makeup, dry/wet, RMS/peak detectors,
  HP/LP sidechain filters, limiter and bypass modes, stereo-linked gain,
  external sidechain ducking, silent connected ports, disconnect restoration,
  CV and LED outputs, reset, finite buffers, rails, and deterministic transient
  gain-reduction trajectories.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512-sample matrix
  completed all 23 scenarios with finite samples, stable buffer identities,
  0 voltage flags, and a 10 V peak (from the documented unipolar CV outputs).
- **Status**: complete for the clean utility-adaptation contract. Analog color
  and lookahead remain explicitly out of scope rather than unresolved defects.

## Implementation Plan for 2026-11-28

**Detector trim and Vari-Mu.** A 4.895 V kick into the default detector produced 5.44 dB peak reduction, versus 22.19 dB at a −30 dB threshold and 10:1. A detector-only trim with a unity default can address either use case. Record a continuous pad under that kick, trace its minimum level and recovery before the next beat, and compare the sidechain-patched and unpatched paths. Keep the saved Comp/Limit knee, stereo link and gain-reduction output as controls. Use *Obsidian 168* r3 to hear the result in context. [Measured detector response](../topics/dsp-upgrade-review.md#6-bus-compression-and-sidechain-depth)

For optional Vari-Mu, trace the static input/output curve with settled 1 kHz steps, then independently measure 10–90% attack/recovery and overshoot following a level jump. Document the time convention. Compare progressive compression alone against the same gain envelope plus tube color at matched output. Listen to the first snare transient, mono bass and recovery of a sustained stereo pad. Check makeup, detector filtering, dry path and neutral trim separately before choosing the ratio curve. [Giannoulis, Massberg & Reiss, compressor design (2012)](https://eecs.qmul.ac.uk/~josh/documents/2012/GiannoulisMassbergReiss-dynamicrangecompression-JAES2012.pdf) · [Manley Variable Mu operating manual](https://static1.squarespace.com/static/582f5ce4e4fcb562b921bdc3/t/606b47fdfadd0b24f0d2b045/1617643525935/VARIABLE%2BMU%2BMANUAL%2BWEB%2BREV%2B5.2.1.pdf)

### Implementation results, 2026-11-28

The 10 ms smoothed detector trim covers −18 to +18 dB before the detector filter. On a default KICK at two beats per second, 48 kHz/128 frames, the peak gain reduction after the first second was 5.437 dB at unity and 4.048 dB with −1.94 dB detector trim. Vari-Mu gave 1.773 and 1.064 dB on the same kicks. Its static gain curve integrates an increasing slope with a 9 dB transition scale. A small cubic color stage changes full-scale peaks by about 5%, and shares gain timing between L and R. The existing attack/release time constants are exponential 63.2% times. The 162 strict-voltage scenarios and six 60-second stress runs passed. [Detector trim and Vari-Mu tests](../../tests/dsp/comp.test.js) · [Long-duration stress fixture](../experiments/effect-bus-stress.mjs)

A flat cubic produced a folded third at −40.2 dBc with a 4 V peak 10 kHz sine. Restricting its nonlinear residual to a two-pole low/mid band reduced the 18 kHz spur to −101.6 dBc at 48 kHz. A 400 Hz sine still produced a −40.7 dBc third harmonic. The direct high band passes at the original latency. With a 5 V detector step, 10 ms Attack and 100 ms Release, the 10–90% gain-reduction durations were within 0.04 ms of 21.97 and 219.72 ms.

### Vari-Mu oversampling plan, 2026-11-28

The low/mid-band cubic already attenuates folded partials. Put its excitation, two poles and transfer inside the 2× interpolation/decimation pair, then align the linear program and gain/mix contribution to the 24-sample resampler latency. Comp, Limit and Bypass retain direct timing. Slew entry and exit over 5 ms and verify the fully dry endpoint in every mode, bounded transitions, and the measured 10 kHz/400 Hz products. [Oversampling filter comparison and acceptance criteria](../topics/dsp-upgrade-review.md#acceptance-criteria-for-implementation)

The 2× transformer measured −166.4 dBc at the previously folded 18 kHz bin and retained a −40.66 dBc third on 400 Hz. Settled Vari-Mu adds 24 samples of latency even at fully dry. Its 5 ms transition primes the delayed path on entry and blends to the live path on exit, including Bypass. A 1 kHz, 4 V peak signal crossed the bypass boundary without the 7.97 V instantaneous jump observed with an abrupt switch.

## Desk color · Implementation Plan (2026-11-28)

The dbx 160A offers an RMS detector and OverEasy compression. That supports a wider progressive knee in our VCA-inspired option. Its exact distortion spectrum is unspecified here. The Vari-Mu option reuses our existing transformer-band residual. Both are original voicings. Provide a Color switch on the existing 8 HP panel. Follow (0) respects every existing Comp, Limit and Vari-Mu setting. Clean, DBX and Vari-Mu explicitly select output color independently of gain law. DBX uses a smooth odd-harmonic VCA residual at 2×, with a modest low-level slope and soft rounding toward the rails. Only the residual gets oversampled. Preserve dry alignment, stereo linking, signed sidechain, GR/Env CV and bypass. Slew timbral transitions at 8 ms and use 1× gain reduction. Check isolated harmonic and knee differences, unchanged legacy captures, reset, rails, and 60 seconds of extreme input. [dbx 160A operator's manual](https://adn.harmanpro.com/product_documents/documents/721_1602283220/dbx160A_Manual_18-2040V-E_original.pdf)

### Independent desk-path verification plan, 2026-11-28

Exercise the four explicit Color positions against Follow, including raised makeup, asymmetric waveforms, stereo-independent bias, zero/partial Mix, switching Bypass on and off, and a long interval of digital silence. Measure both colored outputs and their subnormal tails. Keep the legacy gain law and Follow transfer intact. Probe bypass at ±5 V against its declared direct transfer; verify the first returning colored block after silence.

## DSP Audit (2026-11-28)

A +3 V DC input built a normal DBX color correction. After 1.6 seconds of bypassed silence, reopening that path replayed its old estimate as a 2.924 V spike. Reopening the parallel Mix produced a 0.158 V spike, and reselecting Color carried 0.110 mV. The idle estimator now releases during bypass and whenever its wet contribution is inactive. Re-engagement stays below 1 µV in all three cases. Fully engaged stereo bypass matched both input arrays, including DC. The 60-second 48 kHz test exercises positive and negative DC, hard compression, changing gain-law and color, bypass and reactivation. It checks actual stereo outputs for ±5 V rails, settled silence, finite values and subnormals. Follow under the legacy Vari-Mu gain law matched 2,257,408 historical output samples across the audio and CV ports at three sample rates. [Stress and transfer measurements](../experiments/studio-bus-stress.mjs) · [Focused regression](../../tests/dsp/comp.test.js)

At 1 kHz and 4.5 V peak with unity gain and full Mix, Clean/DBX/Vari-Mu put the third harmonic at −163.8, −31.8 and −40.9 dBc. Fundamental gain was 0.00, −0.49 and −0.13 dB respectively. At 12 and 18 kHz with a 1 V peak input, DBX gain was +0.13 dB and Vari-Mu stayed within +0.006 dB. Both stereo polarities in the sustained-DC test measured below 0.000001 mV after settling. [Measurement fixture](../experiments/studio-bus-stress.mjs)

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 2 px apart and jack bodies 9 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Allow a third knob row if necessary and keep detector menus and stereo/sidechain sockets reachable. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 25 targets at 8 HP. The closest painted knob edges measured 8 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.

## Real-time coefficient evaluation plan

Retain the detector's sample-by-sample response to sidechain audio, filter CV, panel smoothing and gain-reduction state. Reuse attack, release, ratio and filter coefficients while their inputs are constant. Invalidate the cached values when a CV, smoothed control or mode changes. Verify gain reduction, stereo color, limiter attack and automated controls with the existing compressor regressions and compare dynamic-CV renders against the original. [Compressor source](../../src/js/modules/comp/index.js) · [Focused tests](../../tests/dsp/comp.test.js)

A 384,000-sample comparison against the previous implementation across 44.1, 48 and 96 kHz produced identical Float32 outputs with switching modes, detector CV, side filter CV, and changing panel settings.

## Bus overload · Implementation Plan (2026-11-30)

At `8a8a42d` COMP reads the finite program and independent sidechain at their actual voltages. The detector feeds attack/release and the gain computer. At the very end, both the bypass and parallel/colored paths hard-clip at ±5 V. A hot stereo MIX can legitimately supply up to ±10 V. Preserve that information through detection, makeup, the aligned 2× color stages and the parallel mix. Change the delivered rail in both channels, including bypass. Continue indicating output overload on LIMIT, preserving its selected limiter-mode behavior. The existing 6 dB compressor knee governs gain reduction independently of the audio rail. [Giannoulis, Massberg and Reiss, 2012, AES compressor design tutorial](https://aes.org/publications/elibrary/elibrary-page/?id=16354)

Use a polarity-symmetric shoulder with identity gain through 4.5 V (−0.92 dBFS). Above it, add 0.5 V times the excess divided by its hypotenuse with 0.5 V. The slope begins at unity, the second derivative is continuous, and the output approaches 5 V. The intended peak transfer at 5, 6 and 10 V is 4.85355, 4.97434 and 4.99795 V respectively. A narrower 4.8 V exponential shoulder initially preserves 0.56 dB more linear headroom but approaches a flat top sooner. Adding a final full-band oversampling FIR would change latency on the clean/bypass path. The selected host-rate shoulder can still alias on hot treble. [Kahles, Esqueda and Välimäki, 2019, oversampling for nonlinear waveshaping](https://aes.org/publications/elibrary/elibrary-page/?id=20485)

Measure the maximum per-polarity output, monotonic resolution through ±10 V and sample identity below the knee on direct dry, parallel and bypass paths. Use equal and opposite program sweeps and an independent over-range sidechain to detect accidental clipping before gain reduction. A 1 kHz-region, 6 V peak coherent tone at 48 kHz supplies the harmonic/foldback comparison against the released hard clip. Add above-threshold transient and finite-input recovery checks, retain color delay and servo fixtures, then run the focused suite, the 60-second bus stress fixture and the strict-voltage sample-rate/block-size matrix. Saved buses reaching the shoulder can sound different. The existing detector thresholds and timing apply across the full mixer input range.

The old explicit-color DC servo compares delivered audio to the dry component before its ceiling. At 10 V input and 10% Mix the dry target is 9 V, and a 1-second constant input left the output pinned at 5 V for more than 320 ms after silence. Compare delivered audio to the reachable protected dry contribution. Check both polarities for recovery and retain the unmodified comparison for dry contributions in the linear range.

### Measurements

The coherent 6 V peak, 1,001.95 Hz sine (bin 171 of 8,192, 48 kHz) produced −65.0 dBc folded power against −54.6 dBc for the old hard clip. The stock 4.8 V exponential measured −59.7 dBc. At 8 V and 10,013.67 Hz the new and old results were −15.3 and −15.2 dBc, so the host-rate shoulder still produces audible folded harmonics under sustained hot treble. A 9.231 V peak synthetic drum hit (73 Hz decaying body plus 3.2 kHz attack) spent 743 of 8,192 output samples exactly at a rail with the old clip. The revised peak was 4.99723 V with no rail samples, and RMS changed from 2.557 to 2.547 V. A 10 V Peak-mode sidechain still produced the expected 1.9065 V GR with a 0 dBFS threshold and 20:1 ratio. Both Clean and bypass delivered exact samples through 4.5 V. LIMIT lit for hot bypass, and the colored path retained the existing delay alignment.

After one second of opposite-polarity 10 V DC at 10% wet, both colored outputs fell below 3.7 µV within 160 ms of silence. The 60-second automation and reactivation fixture measured zero dry error, zero silent-tail samples above zero, no subnormals and 4.99784 V peak. The 1 kHz, 4.5 V peak Clean/DBX/Vari-Mu harmonic fixture retained its −163.8/−31.8/−40.9 dBc third harmonics. The focused suites passed 50 tests and the strict matrix passed all 186 cases. At 48 kHz/128 frames, nine alternating batches of 250 blocks on an Apple M2 Max/Node 22.22.2 measured median stereo Clean cost of 18.4 µs with 2 V peak program and 25.4 µs with 8 V. The released version measured 19.0 and 21.4 µs. Hot bypass rose from 4.7 to 9.7 µs. [Transfer, alias, detector and recovery regressions](../../tests/dsp/comp.test.js) · [Long-duration stress](../experiments/studio-bus-stress.mjs)
