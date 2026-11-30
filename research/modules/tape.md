# Tape Delay (tape)

## Hardware Reference

- **Working name**: Tape Delay
- **Module ID**: `tape`
- **Category**: `effect`
- **Primary Eurorack reference**: Strymon Magneto, a four-head dTape Echo and Looper Eurorack module with saturation, tape age, crinkle, wow/flutter, varispeed, clock/tap, infinite hold, and CV I/O [S1], [S2].
- **Historical references**: Roland/BOSS Space Echo lineage for multi-head tape echo behavior, saturation, tape age, wow/flutter, runaway feedback, and repeat-rate pitch glide [S4], [S5], [S6]; Echoplex context for moving-head tape echo lineage and slapback/counter-rhythm usage [S10].
- **Practical reference**: ModularGrid Magneto listing for Eurorack format, panel size, power, and common module taxonomy [S8].

This eurorack-js module should be an inspired-by utility/effect, not a clone of Magneto, RE-201, or Echoplex. The goal is to add a distinct tape-style delay path beyond the existing `dly` module: record-level saturation, varispeed modulation, age-dependent bandwidth, low-cut feedback tone shaping, crinkle/dropout irregularities, multi-head timing, tap/clock behavior, and freeze/infinite capture.

## Source Quality Notes

- Strymon's Magneto product page, support FAQ, and user manual are the highest-quality sources for Eurorack-specific CV ranges, head modes, varispeed behavior, and control naming. Magneto's actual dTape algorithm is proprietary, so they define the target behavior but not implementation internals [S1], [S2], [S3].
- BOSS/Roland sources are high-quality for Space Echo behavior because BOSS/Roland designed the original RE-201 lineage and modern RE-202 model. The RE-202 is a pedal rather than a Eurorack module, so its controls are behavioral references rather than voltage references [S4], [S5], [S6], [S7].
- MusicRadar is an independent hands-on review. Use it for observed sonic behavior and usability notes, not for electrical facts [S9].
- ModularGrid is a practical secondary source for Eurorack dimensions/taxonomy and community usage, not authoritative for DSP details [S8].
- DSP sources are reliable for digital delay implementation: Julius O. Smith/CCRMA for fractional delay interpolation [S11], the DAFx 2023 magnetic tape modeling paper for tape-recorder signal-chain components [S12]. They do not prescribe a small browser module panel, so the design below selects a lower-cost approximation.

## Reference Behavior

### Tape Echo Mechanics

- Tape echo records audio to a moving medium and plays it back from one or more heads. Delay time is controlled by tape speed and/or head spacing. Magneto explicitly separates tap/head spacing changes from speed/pitch changes: tap changes delay without pitch movement, while speed changes produce varispeed pitch artifacts [S2].
- Classic multi-head Space Echo designs use multiple playback heads and combinations to create rhythmic repeats. BOSS RE-202 keeps a mode selector for 12 head combinations and describes delay heads 2, 3, and 4 as 2x, 3x, and 4x the head-1 delay [S7].
- Magneto's Echo mode uses four playback heads and one record head; its Even clock examples map head 1 to 1/16, head 2 to 1/8, head 3 to dotted 1/8, and head 4 to 1/4 for a tapped quarter-note delay [S2].
- High feedback causes self-oscillation. Magneto and RE-202 both document playable runaway/self-oscillation behavior shaped by tape speed and tone controls [S1], [S2], [S4], [S7].

### Tone, Saturation, And Irregularity

- Record level is a core tape-delay control. Magneto's REC LVL feeds the record head and moves from clean repeats to fatter saturation [S1], [S2]. RE-202's Saturation control models tape compression and preamp coloration [S4], [S7].
- Tape age is primarily a bandwidth/tone control. Magneto describes fresh tape as full bandwidth and clockwise tape age as warmer repeats [S1]. BOSS describes new/aged tape as changing tone and wavering [S7].
- Wow/flutter are tape-speed fluctuations from motor/tape mechanics. Strymon describes a dedicated control for mechanically related speed variation [S1], and BOSS describes natural tape modulation from motor speed fluctuations, friction, wow, and flutter [S4].
- Crinkle/dropout behavior comes from tape irregularities. Magneto uses "Crinkle" for friction, creases, splices, and contaminants, from clean tape to mangled tape [S1].
- MusicRadar observed that the tape-mechanics controls become more pronounced at slower tape speeds, that Tape Age behaves like a low-pass filter, Crinkle makes the tape sound damaged, Wow/Flutter controls speed fluctuation, and record level ranges from warm richness to gritty distortion [S9].

## Proposed eurorack-js Specification

### Metadata

```javascript
{
    id: 'tape',
    name: 'TAPE',
    hp: 10,
    color: 'module-color-three',
    category: 'effect'
}
```

Use `hp: 10` so the panel can expose the tape-specific controls without becoming denser than the current browser UI can read. If implementation finds the declarative layout too crowded, use a custom renderer but keep the DSP contract unchanged.

### Controls

| Control | Param | Range | Default | Behavior |
|---------|-------|-------|---------|----------|
| Time | `time` | 0-1 | 0.45 | Nominal head-4 delay time, exponentially mapped from 50ms to 2500ms. |
| Feedback | `feedback` | 0-1 | 0.35 | Repeat regeneration. Internally clamp below runaway unless soft saturation/limiting is active. |
| Mix | `mix` | 0-1 | 0.45 | Dry/wet blend. 0 is dry only, 1 is wet only. |
| Drive | `drive` | 0-1 | 0.25 | Record-head gain into soft saturation. |
| Age | `age` | 0-1 | 0.35 | Tape bandwidth loss and repeat darkening; higher values lower the feedback low-pass cutoff and slightly increase hiss/noise. |
| Low Cut | `lowCut` | 0-1 | 0.2 | Feedback high-pass tone shaping. Low values keep bass; high values thin repeats for magnetic-drum/dub-style echoes. |
| Wow | `wow` | 0-1 | 0.15 | Combined slow wow and faster flutter delay modulation. |
| Crinkle | `crinkle` | 0-1 | 0.05 | Random dropouts, splice bumps, short friction speed perturbations, and the dropout LED amount. |
| Freeze | `freeze` | 0/1 | 0 | Infinite/hold mode. Disables record-head writes and loops the current buffer content. |
| Heads | `headMode` | 0/1/2 | 1 | Button bank: 0 = single head, 1 = even multi-head, 2 = triplet multi-head. |

### Inputs

| Input | Port | Type | Behavior |
|-------|------|------|----------|
| In | `audio` | `audio` | Audio input, +/-5V nominal. Silence when unpatched. |
| Time CV | `timeCV` | `cv` | +/-5V maps to +/-0.5 normalized `time` before clamp. |
| Speed CV | `speedCV` | `cv` | 1V/oct varispeed multiplier, useful range -3V to +3V, clamped before use. Positive voltage shortens delay and raises pitch; negative voltage lengthens delay and lowers pitch. |
| Feedback CV | `feedbackCV` | `cv` | +/-5V maps to +/-0.5 feedback amount before clamp. |
| Mix CV | `mixCV` | `cv` | +/-5V maps to +/-0.5 mix amount before clamp. |
| Tap | `tap` | `trigger` | Rising edge above 2.5V sets the nominal head-4 delay from the interval between taps, clamped to 50ms-2500ms. |
| Freeze Gate | `freezeGate` | `gate` | Gate >=1V engages freeze while high. ORed with the panel Freeze switch. |

### Outputs

| Output | Port | Type | Behavior |
|--------|------|------|----------|
| Out | `out` | `audio` | Mono processed output, soft-clipped/clamped to +/-5V. |
| Clock | `clock` | `gate` | 10V, 5ms pulse at the current head-4 delay period; follows tap/time/speed. |

### LEDs

| LED | Meaning |
|-----|---------|
| `level` | Output level normalized to 0-1 from post-mix peak. |
| `freeze` | Lit while panel Freeze or Freeze Gate is active. |
| `clock` | Lit during the generated clock pulse. |
| `dropout` | Shows current crinkle/dropout attenuation amount. |

### Normalization

- `audio` unpatched: zero-filled every process block, following the app's audio-input reset pattern.
- CV inputs unpatched: zero modulation.
- `freezeGate` unpatched: off.
- `tap` unpatched: internal time comes from the Time knob and Time CV.
- No stereo normalization in v1. Magneto/RE-202 stereo behavior, panning, psycho-acoustic widening, and mono summing are future expansion items.

## Voltage Contract

- Audio input: +/-5V nominal. Values above nominal are allowed into the record saturation stage, but output must remain within +/-5V.
- Audio output: +/-5V nominal and bounded. Use a final soft clip or clamp to prevent self-oscillation from exceeding the rack standard.
- CV inputs:
  - `timeCV`: bipolar CV, +/-5V = +/-0.5 normalized Time.
  - `speedCV`: pitch-style CV, -3V to +3V = 1V/oct over a six-octave control span before practical clamp. Use `speedRatio = 2 ** clamp(speedCV, -3, 3)`.
  - `feedbackCV` and `mixCV`: bipolar CV, +/-5V = +/-0.5 normalized parameter movement.
- Trigger input: `tap` rising edge threshold is >2.5V. Ignore retriggers closer than 10ms to avoid switch bounce and audio-rate false taps.
- Gate input: `freezeGate` is high at >=1V.
- Gate output: `clock` emits 0V low and 10V high for 5ms per pulse.
- Pitch tracking: no audio pitch CV output. `speedCV` follows 1V/oct behavior only for varispeed delay motion and self-oscillation pitch.
- Reset behavior: clear buffers, filters, modulation phases, PRNG/dropout state, tap history, clock pulse state, outputs, and LEDs.

## DSP Plan

### Model Choice

Use an inspired-by tape-delay approximation:

1. Mono circular delay buffer with a 4 second maximum allocation.
2. Record path: input gain, tape saturation, optional freeze write inhibit.
3. Tape path: multi-head fractional reads from one delay buffer.
4. Feedback path: selected wet-head mix through low-cut, age low-pass, soft saturation, and feedback gain.
5. Mechanics: slow wow LFO, faster flutter LFO, and smoothed random crinkle modulation applied to delay read time.
6. Output path: dry/wet mix, bounded output, level LED.

Do not implement Magneto's looper, phrase sampler, spring reverb, reverse transport, pause/scrub, send/return, stereo panning, custom head levels, pitch quantize, or per-head feedback in v1. Those features are real but would turn this queue item into several modules.

### Delay Time And Head Modes

Compute a base head-4 delay in samples:

```javascript
const normalizedTime = clamp(time + timeCV[i] / 10, 0, 1);
const baseMs = expMap(normalizedTime, 50, 2500);
const speedRatio = Math.pow(2, clamp(speedCV[i], -3, 3));
const head4DelaySamples = baseMs * sampleRate / 1000 / speedRatio;
```

Apply wow/flutter/crinkle as a small modulation around each read delay:

```javascript
const wowOffset = wowDepthSamples * (
    Math.sin(wowPhase) * 0.65 +
    Math.sin(flutterPhase) * 0.25 +
    crinkleNoise * 0.10
);
const readDelay = clamp(headDelay + wowOffset, minDelaySamples, maxDelaySamples);
```

Head ratios:

| `headMode` | Head ratios relative to head 4 | Notes |
|------------|--------------------------------|-------|
| 0 Single | `[1.0]` | Direct tape delay. |
| 1 Even | `[0.25, 0.5, 0.75, 1.0]` | Space Echo/Magneto-style rhythmic repeats. |
| 2 Triplet | `[1 / 6, 1 / 3, 2 / 3, 1.0]` | Triplet subdivision option inspired by Magneto head spacing. |

Normalize wet-head gains so multi-head modes do not exceed the single-head wet level for the same input. Suggested wet gains before normalization: Single `[1]`; Even `[0.35, 0.45, 0.65, 1.0]`; Triplet `[0.35, 0.5, 0.75, 1.0]`.

### Fractional Delay

Use cubic or 3rd-order Lagrange interpolation for moving delay reads if implementation cost is acceptable. Linear interpolation is acceptable for v1 if output is already tape-bandlimited, but tests should allow small timing tolerances. CCRMA notes that linear interpolation is inexpensive and can sound good at high sample rates, but its amplitude error is more audible in feedback loops; allpass interpolation removes amplitude error at the cost of delay error and state complexity [S11]. This module should prefer stable behavior and low CPU over perfect tape transport modeling.

### Saturation And Tone

Record-head saturation:

```javascript
const driveGain = 1 + drive * 8;
const recorded = Math.tanh(input * driveGain) / Math.tanh(driveGain);
```

Feedback path:

1. Wet multi-head sum.
2. One-pole high-pass controlled by `lowCut`, approx 20Hz-1000Hz.
3. One-pole low-pass controlled by `age`, approx 18000Hz fresh to 1200Hz old.
4. Soft saturation with a lower drive than the record stage.
5. Feedback gain clamp, target max around 0.98 in normal use. Allow musical self-oscillation near max through bounded saturation, never unbounded numeric growth.

Tape hiss/noise should be very low and only mixed into the wet/feedback path as `age` and `crinkle` increase. Keep noise deterministic or seedable in tests.

### Crinkle And Dropouts

Use a small deterministic PRNG inside the DSP instance.

- At low `crinkle`, add slow random delay jitter and rare shallow dropouts.
- At high `crinkle`, add more frequent wet-path attenuation events, short splice bumps, and higher dropout LED brightness.
- Dropouts should affect wet/repeats more than dry input.
- Event lengths should be musical and testable, for example 10ms-80ms.
- Never allow crinkle to write NaN, create denormal explosions, or resize the buffer.

### Tap And Clock

- `tap` measures interval between valid rising edges. First tap stores time; second and later taps update internal tapped delay time. If no valid interval exists, Time knob drives delay.
- Tapped delay should either update the effective time immediately with a short smoothing ramp or slew delay samples over 10ms-30ms to avoid clicks.
- `clock` output follows head-4 delay and emits a 10V pulse for 5ms each period. If delay time changes, keep phase continuous where practical.

### Freeze

Freeze is Magneto-style Infinite adapted to a compact module:

- When active, stop writing new record/feedback material into the delay buffer.
- Continue reading the existing buffer at the current speed/time, so `speedCV`, `wow`, `age`, and `lowCut` still affect playback.
- Input still passes through dry path according to `mix`; at `mix = 1`, freeze is wet-only.

## Expected Differences From Hardware

- The module is mono, while Magneto and RE-202 are stereo-capable.
- No physical erase/record/playback head hysteresis model. The record path uses soft saturation and filtering rather than magnetic hysteresis.
- No spring reverb, Sound-on-Sound looper, phrase sampler, reverse, pause/scrub, send/return, custom panning, or clock outputs per head.
- Delay range is 50ms-2500ms nominal, not Magneto's 15 second tap range or two minute loop range. This keeps browser memory and test runtime small.
- Crinkle/dropout is a musical stochastic approximation. Exact tape defects and splice mechanics are not specified by manufacturers.
- `speedCV` copies Magneto's useful 1V/oct concept, but the module is not expected to be a calibrated oscillator except during feedback self-oscillation.

## Assumptions And Contradictions

- **Delay range**: Magneto documents very wide delay/loop ranges [S2], while a focused browser module should use a smaller range. Use 50ms-2500ms nominal with a 4 second buffer to cover modulation and slow speed.
- **Pitch behavior**: Magneto separates tap/head spacing from speed and pitch [S2]. This module exposes both Time CV and Speed CV; Time CV is a standard parameter modulation path, while Speed CV is the varispeed/pitch path.
- **Electrical levels**: Magneto specifies 20Vpp max audio I/O and -5V to +5V continuous CV for several inputs [S2], while eurorack-js standard audio is +/-5V and gate/trigger levels are app-defined. Use the app standards for all behavior.
- **Tape aging details**: BOSS and Strymon agree that age changes tone/wavering, but exact curves are not public [S1], [S7]. Use low-pass bandwidth reduction plus modest noise/dropout increase.
- **Wow/flutter rates**: No source gives a required numeric LFO mix for this module. Choose musical low-frequency ranges and test qualitative behavior.
- **Review typo**: MusicRadar writes "Wow and utter" in one sentence, clearly meaning "Wow and Flutter" from the surrounding context and the hardware control name [S9].

## Test Targets

Focused tests should be written before implementation in `tests/dsp/tape.test.js`.

1. **Initialization**
   - Creates `params`, `inputs`, `outputs`, `leds`, delay buffer, filters, PRNG state, and clock state at default sample rate/buffer size.
   - Defaults match the panel contract.

2. **Output Ranges And Silence**
   - Unpatched/zero audio input produces silence except optional near-zero hiss when age/crinkle are explicitly raised; default must be silence.
   - Output remains within +/-5V under high input, high drive, and high feedback.
   - No output sample is NaN or infinite.

3. **Delay Timing**
   - An impulse appears near the expected head-4 delay for single-head mode.
   - Even mode produces taps near 0.25x, 0.5x, 0.75x, and 1.0x the head-4 delay.
   - Triplet mode produces taps near 1/6, 1/3, 2/3, and 1.0x.

4. **Control Extremes**
   - `time` minimum and maximum map to the expected delay range.
   - `mix = 0` returns dry input; `mix = 1` returns wet-only after the delay.
   - `feedback = 0` gives one repeat; higher feedback gives decaying repeats; max feedback stays bounded.
   - `drive` compresses high input more than low input and never hard-clips internally to NaN.
   - `age` reduces high-frequency content in repeats.
   - `lowCut` reduces low-frequency content in repeats.
   - `wow` creates time-varying delay output without discontinuities.
   - `crinkle` produces deterministic wet attenuation/dropout events with the seeded PRNG and drives `leds.dropout`.

5. **CV Inputs**
   - `timeCV` at +5V and -5V shifts normalized time by about +/-0.5 before clamp.
   - `speedCV` follows 1V/oct ratios within clamp: +1V roughly halves delay time, -1V roughly doubles delay time.
   - `feedbackCV` and `mixCV` apply +/-0.5 modulation and clamp safely.

6. **Tap, Gate, And Clock**
   - `tap` ignores sub-threshold voltages and triggers on rising edges >2.5V.
   - Two taps set a new delay interval within clamp.
   - Very short tap intervals are clamped/ignored according to the bounce rule.
   - `freezeGate` engages freeze at >=1V and releases below 1V.
   - `clock` output emits 0V/10V pulses with 5ms duration.

7. **Freeze**
   - When freeze is active, new input no longer writes into the wet buffer.
   - Existing buffer content keeps playing and can still be affected by speed/tone controls.
   - `leds.freeze` reflects panel or gate freeze.

8. **Reset And Buffer Integrity**
   - `reset()` clears buffers, filter states, outputs, LEDs, tap history, clock state, dropout state, and modulation phases.
   - Processing fills the full output buffers every block.
   - Audio input follows the app's unpatched-input reset pattern when routing replaces the module input buffer.

## Implementation Plan

- **Module ID**: `tape`
- **Category**: `effect`
- **Branch/worktree**: Research-only pass in `/Users/orderandchaos/code/eurorack-js`; implementation should use a future `module/tape` worktree/branch before code changes.
- **DSP model**: Inspired-by mono tape delay with circular buffer, multi-head reads, cubic or linear fractional interpolation, record-head saturation, age/low-cut feedback filters, wow/flutter modulation, deterministic crinkle/dropouts, tap/clock handling, freeze write inhibit, and bounded output.
- **Params**: `time`, `feedback`, `mix`, `drive`, `age`, `lowCut`, `wow`, `crinkle`, `freeze`, `headMode`.
- **Inputs**: `audio`, `timeCV`, `speedCV`, `feedbackCV`, `mixCV`, `tap`, `freezeGate`.
- **Outputs**: `out`, `clock`.
- **LEDs**: `level`, `freeze`, `clock`, `dropout`.
- **Factory patch**: During implementation, add `src/js/config/patches/test-tape.js` only if factory-patch scope is approved. Suggested patch: VCO or noise burst through `tape` into `out`, with `clock` into `scope` or `plot` for visible timing.
- **Focused tests**: `npm test -- tests/dsp/tape.test.js tests/rack/module-contracts.test.js tests/research/module-queue.test.js`
- **Full validation command**: `npm test`
- **Known assumptions**: Mono v1, reduced delay range, proprietary hardware algorithms approximated with filters/saturation/modulated delay, no looper/sampler/spring/reverse/pause/stereo panning, deterministic PRNG for tests.
- **Shared framework changes**: None expected. Use existing declarative UI where possible; use a custom renderer only if the 10HP control layout is not readable.

## Potential Improvements

- Stereo output with head panning modes.
- Per-head level and feedback buttons.
- Reverse and pause/tape-stop transport.
- Sound-on-Sound looper mode derived from the current `loop` module.
- Spring reverb send after delay.
- Send/return insert path if the app adds internal module sidechain routing.
- Pitch quantize for self-oscillation.
- Optional high-quality allpass or Lagrange interpolation setting.

## Sources

- [S1] [Strymon Magneto Tape Delay & Looper Eurorack Module](https://www.strymon.net/product/magneto/) - Strymon, product page, current page accessed 2026-07-09. Supports: Eurorack tape-delay reference, four-head dTape, saturation, age, crinkle, wow/flutter, spring, transport, CV/control overview, specs summary.
- [S2] [Magneto User Manual REV B](https://www.strymon.net/manuals/Magneto_UserManual_REVB.pdf) - Strymon, May 2018, accessed 2026-07-09. Supports: panel controls, modes, speed/pitch behavior, head spacing, CV ranges, trigger ranges, clock outputs, block diagram, audio level specs.
- [S3] [Magneto Support FAQ](https://www.strymon.net/support/magneto/) - Strymon, current support page accessed 2026-07-09. Supports: delay/tap ranges, speed CV 1V/oct notes, loop/sample behavior, CV input types, transport behavior, stereo handling, firmware notes.
- [S4] [BOSS RE-202 Space Echo](https://www.boss.info/us/products/re-202/) - BOSS/Roland, product page, accessed 2026-07-09. Supports: Space Echo history, RE-201 behavior, saturation, wow/flutter, tape age, repeat-rate pitch glide, runaway feedback, control list, specifications.
- [S5] [History of the Space Echo](https://articles.boss.info/history-of-the-space-echo/) - Paul White/BOSS Articles, 2022 era, accessed 2026-07-09. Supports: historical timeline, Space Echo lineage, Warp/Twist context, continued use.
- [S6] [Space Echo Sounds and How to Use Them](https://articles.boss.info/space-echo-sounds-and-how-to-use-them/) - Paul White/BOSS Articles, 2022 era, accessed 2026-07-09. Supports: tape saturation explanation, user-level Space Echo control behavior, Warp/Twist behavior.
- [S7] [RE-202 Reference Manual](https://static.roland.com/assets/media/pdf/RE-202_reference_eng01_W.pdf) - BOSS/Roland, reference manual, accessed 2026-07-09. Supports: panel descriptions, tape new/aged behavior, saturation, wow/flutter, mode selector, head combinations, repeat-rate and intensity behavior.
- [S8] [Strymon Magneto on ModularGrid](https://modulargrid.net/e/strymon-magneto) - ModularGrid, page last changed 2024-12-02, accessed 2026-07-09. Supports: 28HP/41mm/210mA specs, Eurorack categories, common feature summary.
- [S9] [Strymon Magneto review](https://www.musicradar.com/reviews/strymon-magento) - Philip Wise, MusicRadar, 2018-08-20, accessed 2026-07-09. Supports: independent observed behavior for tape age, crinkle, wow/flutter, record saturation, self-oscillation, head spacing, transport controls, send/return, looper/sample workflows.
- [S10] [Mike Battle Oral History](https://www.namm.org/library/oral-history/mike-battle) - NAMM Oral History Program, interview date 2002-07-19, accessed 2026-07-09. Supports: Echoplex inventor context and early tape-echo musical use.
- [S11] [Fractional Delay Filtering by Linear Interpolation](https://ccrma.stanford.edu/~jos/pasp/Fractional_Delay_Filtering_Linear.html) - Julius O. Smith III, CCRMA/Stanford, Physical Audio Signal Processing, accessed 2026-07-09. Supports: fractional delay interpolation, linear interpolation trade-offs, feedback-loop amplitude-error warning, allpass alternative.
- [S12] [Neural modeling of magnetic tape recorders](https://arxiv.org/abs/2305.16862) - Otto Mikkonen, Alec Wright, Eloi Moliner, Vesa Valimaki, DAFx 2023/arXiv, submitted 2023-05-26, accessed 2026-07-09. Supports: tape-recorder signal chain components: hysteretic nonlinearity/filtering, fluctuating transport delay, and additive noise.

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/tape.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30)

- **Discontinuities found**: block-step Time changes immediately replaced the
  delay read position, and the Heads selector immediately replaced one wet
  multi-head sum with another. Both could create full-band clicks unrelated to
  the modeled tape signal.
- **Remediation**: knob/Time-CV delay changes now slew with a 20 ms time
  constant; head-layout changes crossfade over 10 ms. The first process call
  initializes directly to the selected settings so impulse timing is unchanged.
- **Tap trade-off**: accepted tap edges still update immediately. This preserves
  the measured interval and a transient located exactly one tapped period in
  the past; slewing through the buffer can skip that transient. Tests lock both
  exact tap timing and smooth ordinary Time-control transitions.
- **Voltage contract**: Time, Speed, Feedback, and Mix CV now explicitly declare
  the documented app adaptation of -5..+5 V with a 0 V normal. Speed remains
  1 V/oct and is bounded internally to +/-3 octaves.
- **Coverage**: focused tests characterize single/even/triplet impulse timing,
  record saturation, feedback decay, age/low-cut spectra, wow, deterministic
  crinkle/dropouts, all CVs, tap threshold/debounce, clock pulse width, freeze,
  Time and Heads transitions, output rails, reset, and buffer identity.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512-sample matrix
  completed all 21 scenarios with finite samples, stable buffers, no voltage
  flags, 5 V audio peaks, and documented 10 V clock peaks.
- **Status**: complete for the researched mono tape-delay adaptation.

## Implementation Plan for 2026-11-28

**Feedback, stereo transport and surface texture need separate auditions.** Start with the measured single-head 50 ms feedback fixture. Repeat at both input polarities and log DC before and after the final rail, time on the rails and recovery after mute. At full feedback the current +0.25 V probe reads +0.04114 V post-clamp. Compare additional headroom with alternative wet gain staging while keeping the dry path and ordinary public feedback settings as controls. Verify *Copper & Vactrol 168* r4 and *Fracture 168* r1 at original gain. [Baseline settings and headroom measurements](../topics/dsp-upgrade-review.md#tape-and-wavetable-findings)

Feed distinct tones into L and R using the legacy left jack, then a centered 60 Hz note. Verify separation, mono sum, zero added width at the neutral setting and shared transport with independent channel state. Mark a captured 440 Hz phrase and measure 220 Hz and doubled inter-onset intervals during 0.5× playback. Decide capture horizon, stop/rejoin behavior and Tap/Clock/Freeze interaction using that recording. For Crinkle, inspect the broadband envelope against HF loss on a quiet sustained chord. Calibrate added Hiss at feedback zero in RMS relative to digital full scale and check its accumulation at high feedback. Compare with speed/transport behavior and magnetic coloration independently. [Otari MX-5050BIII transport specifications](https://www.otari.com/support/vintage/mx5050/spec.html) · [Chowdhury, tape transport and magnetization (2019)](https://dafx.de/paper-archive/2019/DAFx2019_paper_3.pdf)

### Implementation results, 2026-11-28

At 48 kHz/128 frames, the 60-second single 50 ms head, max drive/feedback, full-wet probe now measured −0.000254 V mean for +0.25 V excitation and +0.000254 V for −0.25 V over the final 30 seconds. Both channels peaked at 4.250 V, with 2.511 V RMS and zero time at either rail. Above 0.68 feedback the wet delivery gain progressively reserves headroom. A servo removes the mean of any remaining wet clipping error. The original record loop can still sustain itself at maximum feedback. Ten seconds after external excitation stopped, the stereo stress fixture retained 3.58–3.63 V peaks, and reset cleared the loop to zero. [Long-duration stress fixture](../experiments/effect-bus-stress.mjs)

L and R have separate four-second echo buffers, filters and two-second wet histories. Tap and Clock keep their live timing under a captured gesture. Freeze holds the echo record writes. Half and Stop read the held wet history with a 20 ms splice and a shared playback speed ramp. Half converted 440 Hz to 220 Hz and doubled recorded 100 ms marker spacing. Stop reached silence, and Live crossfaded back to the running echo. Hiss at full scale with feedback/age/crinkle off measures within 0.5 dB of −55 dBFS RMS relative to 5 V. The extra playback hiss stays outside the regenerative path. Crinkle emphasizes a brief loss of treble. The 162 strict-voltage scenarios passed. [Stereo, transport, texture and DC tests](../../tests/dsp/tape.test.js)

### Studio record path plan, 2026-11-28

Classic records and clips the input and filtered feedback at the host rate. Add a separately saved Studio record switch (`recordMode` 1) and keep 0 as the Classic default. Compare both at zero Age/Wow/Crinkle using a coherent 8 kHz-region sine and single head. Oversample record and feedback together, including their summed record rail, at 2× with the shared filtered resampler. The FIR adds 24 host samples to each Studio pass. Preserve the dry path, clock period, captured transport and every existing Classic timing fixture. Crossfade record-mode edits and verify both polarities of maximum-feedback DC again. [Oversampling filter comparison and acceptance criteria](../topics/dsp-upgrade-review.md#acceptance-criteria-for-implementation)

The 2× prototype's largest off-harmonic bin at 48 kHz with a full-drive 3 V peak 10 kHz sine was −32.4 dBc. Studio therefore uses two cascaded stages (4×) and caps the record gain at 7×. The final largest off-harmonic bin was −64.83 dBc, compared with −16.84 dBc in Classic. The 18 kHz bin from the folded third fell to −78.05 dBc. Each pass adds 36 host samples of group delay (0.75 ms at 48 kHz). The direct dry signal and Clock retain their original timing. The maximum-feedback 60-second Studio DC fixture measured absolute mean 0.000423 V, 2.535 V RMS, peaks of 4.164 V and zero rail hits for both polarities. The expanded matrix passed 174 strict-voltage scenarios. [Record latency, spectral rejection and DC regressions](../../tests/dsp/tape.test.js)

With Studio selected, the VCO → three SATs → TAPE → VERB → SHIMMER → Vari-Mu COMP → OUT worklet ran 1,408 blocks at 48 kHz/128 frames in Chromium 149 on an Apple M2 Max. Whole-graph p99 was 1 ms with a 1 ms timer and a 2.667 ms deadline.

## Desk tape · Implementation Plan (2026-11-28)

Strymon's Tape Crinkle evokes splices, creases and wear. The existing stereo record loop already shapes these events with short high-frequency losses, and its Studio record stage passed the 10 kHz alias and bipolar feedback fixtures above. Select Studio when adding TAPE from the sidebar. Retain Classic as the patch-format default for saved racks missing recordMode, retain the full existing port contract, and keep delay, transport, dry path and CV at host rate. Re-run both polarity stress fixtures and test insertion versus load. [Strymon El Capistan v2 manual](https://www.strymon.net/manuals/ElCapistan_v2_UserManual_RevC.pdf)

### Independent desk-path verification plan, 2026-11-28

Run a 60-second Studio sequence with transport and recording-mode changes, dark and bright drive, opposite DC polarities, and a quiet interval with noise, wow and feedback set to zero. Check for retained nonlinear-filter state when Studio returns, time the wet path and verify original-speed dry operation. Compare the 10 kHz foldback against Classic. Only adjust state sanitation that the new cases reproduce; preserve existing Classic recordings and saved behavior.

## DSP Audit (2026-11-28)

A 4 V impulse into the Studio record path left 6,354 float32 subnormal samples in the first 1.6 seconds of one output. The feedback and clipping-error memories now clear residuals below 10⁻²⁴ V once Studio has been used. This also cleans the decaying tail after returning to Classic. A processor that only uses Classic keeps its original arithmetic. The isolated impulse and 60-second automation test both returned digital silence with zero subnormal samples. The settled dry path was sample-exact. After a recording-mode change in silence the test captured zero output on both channels. Classic-only operation matched 1,693,056 historical audio/clock samples at three rates. [Impulse regression](../../tests/dsp/tape.test.js) · [60-second stereo test](../experiments/studio-bus-stress.mjs)

The 48 kHz maximum-feedback Studio run applies +0.25 and −0.25 V simultaneously to separate channels for 60 seconds. The last 30 seconds measured −0.423 and +0.423 mV mean, 2.535 V RMS and 4.164 V peak. Short-window means can vary with the phase of this sustained feedback oscillation. At feedback 0.4 the settled signed means were below 0.000001 mV. A 3 V peak, 10 kHz source with full drive gave an 18 kHz alias of −78.05 dBc in Studio and −16.84 dBc in Classic. [Reproducible drive, bandwidth and DC fixtures](../experiments/studio-bus-stress.mjs)

## 2026-11-28 panel-width review

### Implementation Plan

The 10 HP rack capture and a Chromium trial at 8 HP established the layout baseline. Keep the nine trim pots, transport menu, three head choices and both existing jack groups. The narrower columns bring stereo inputs and outputs closer together. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 144 CSS px at 8 HP. Both Factory and plain skins kept all 26 controls and jack targets accessible, with 20 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 2 px apart and jack bodies 10 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Keep nine trim pots and separate the three head buttons. Confirm transport switches and jacks clear the adjacent controls. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 26 targets at 8 HP. The closest painted knob edges measured 8 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.

## Studio processing cost · Implementation Plan (2026-11-30)

At revision `7fc027d` a stereo Studio pass interpolates the record and feedback voltages separately at 4×, saturates each, sums them before the record rail, then decimates twice. Both channels read identical moving head positions from independent histories. Preserve the coefficients, gain, feedback, smoothing, seeded hiss, transport and operation order in each signal path. Calculate head positions once for both channels and reuse fixed transfer coefficients. Specialize the shared symmetric halfband dot product only if the same taps, latency and samples survive and a warmed comparison shows a gain. A shorter filter could save more work but would change the documented alias response. Compare both channels and clock with the original on stereo drive, low/high feedback, head/record switches, time CV and freeze at multiple rates. Run the existing alias and history regressions. Measure with independent L/R input and report the 48 kHz/128-frame cost. [Studio record regression](../../tests/dsp/tape.test.js) · [Halfband reference](../../src/js/utils/oversampling.js)

The Studio path now reuses the drive normalization while the knob is steady. Left and right heads share interpolation positions and keep separate samples, filter states, capture buffers and feedback histories. The 49-tap halfband uses contiguous mirrored histories and sums its original coefficients in the original order. Direct convolution at both polyphase outputs and a stereo crossfeed/wraparound test cover the change. The strict voltage matrix passed all 174 scenarios. Against `7fc027d`, 1,016,832 clock and stereo output values matched exactly across 44.1 and 48 kHz at 128 frames and 96 kHz at 512 frames, with independent inputs, Time/Speed CV, Drive automation, high feedback and record/head/freeze/transport changes. The existing 10 kHz alias and 36-sample Studio delay regressions passed. [Stereo and alias tests](../../tests/dsp/tape.test.js) · [FIR oracle](../../tests/utils/oversampling.test.js)

### Studio native-kernel implementation plan, 2026-11-30

The integrated worklet still misses its 128-frame deadline on the dense stereo rack. A provisional 4.2 KB scalar WebAssembly record stage reduced the already optimized stereo module from 224 to 124 µs per 48 kHz block in alternating Node runs. A block submission with deferred writes would require fallback whenever a moving head reads the current block. Keep the native boundary at one record sample instead. JS retains head timing, noise, freeze, gestures and the two independent feedback signals. The native stage keeps the two 2× stages, double-precision histories, record/feedback nonlinearities and rail at each high-rate sample. Prepare the program during worklet setup, keep a JS implementation for restricted runtimes, and compare both stage outputs directly, including sweeps, maximum feedback, rail inputs and reset. Reproduce the embedded program from the checked-in Rust source without fetching libraries. [Existing 4× implementation and normalization](../../src/js/modules/tape/index.js)

The shared native program uses a dedicated 64 KiB memory page per effect instance, with two independent tape histories. It computes the signal's tanh at double precision using a 1/64 reference grid and the addition theorem. The direct nonlinear/FIR comparison stayed within 2×10⁻¹⁴ V against JavaScript, including hot ±30 V input, feedback and a right-only reset. Every Float32 output matched `7fc027d` in the 1,016,832-sample automated render. On an Apple M2 Max under variable load, seven alternating warm batches of 256 stereo 128-frame blocks at 48 kHz gave median Node 22.22.2 thread CPU times of 565 µs for the original, 394 µs for the revised JavaScript, and 313 µs for the native path. Both Studio implementations preserve the minimum delay and write each recorded sample before the next host sample's head reads. [Native parity test](../../tests/dsp/tape-studio-kernel.test.js) · [Source and reproducible build](../../wasm/dsp-kernels/README.md)

The 60-second automation fixture returned zero dry-path error, zero subnormal samples and digital silence after transport and mode edits. At maximum feedback with opposite ±0.25 V inputs, the final 30 seconds measured ∓0.423 mV DC, 2.535 V RMS and a 4.164 V peak. On the 10 kHz drive probe the folded 18 kHz component remained −78.05 dBc in Studio and −16.84 dBc in Classic. [Repeatable stress and spectrum measurements](../experiments/studio-bus-stress.mjs)
