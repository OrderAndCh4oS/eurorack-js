# Granulita Versio (granulita)

## Implementation Plan for the November 2026 correction

AC-couple both inputs to the `granulita` grain recorder at 18 Hz. Filtering here protects direct grains and their send to all six feedback combs per channel. The Blend dry path keeps its existing response. Use independent scalar histories per channel, including during freeze, and clear them on reset. Measure settled stereo DC, dry and wet endpoints, and an audible bass tone with the Copper settings. [Julius O. Smith III, *Introduction to Digital Filters*, DC blocker](https://www.dsprelated.com/freebooks/filters/DC_Blocker.html)

Run the stereo DSP tests, strict voltage matrix and full unit suite on `main`. Five public patches use GRANULITA, including Copper & Vactrol 168.

## Hardware Reference
- **Based on**: [Noise Engineering Granulita Versio](https://noiseengineering.us/products/granulita-versio/)
- **Manual**: [Granulita Versio Manual](https://manuals.noiseengineering.us/gv/)
- **Platform**: Versio DSP platform (10HP, stereo in/out)
- **ModularGrid**: [Granulita Versio](https://modulargrid.net/e/noise-engineering-granulita-versio)

## Specifications

### Physical
- **Width**: 10HP
- **Power**: +12V 125mA, -12V 10mA
- **Internal Sample Rate**: 96kHz
- **Audio Processing**: 32-bit

### Description
Stereo granular chord generator and resynthesizer with reverb/atmosphere. Takes audio input, granularizes it, and creates chords by pitch-shifting multiple "voices" according to selectable chord types.

### Controls (7 knobs)

| Knob | Parameter | Range | Description |
|------|-----------|-------|-------------|
| **Blend** | Dry/wet | 0-1 | Dry/wet balance |
| **Pitch** | Pitch offset | -1 to +1 octave | Unquantized pitch transposition |
| **Chord** | Chord type | 0-15 (16 chords) | Selects chord/interval type |
| **Voice** | Root tracking | 0-3 | Which chord voice tracks input pitch |
| **Verb** | Reverb | 0-1 | Decay (0-0.5), shimmer (0.5-0.75), infinite (0.75-1) |
| **Count** | Grain count | 0-32 | Number of simultaneous grains |
| **Length** | Grain length | 16ms-4s | Duration of each grain |

### Switches (2 three-position)

**Direction Switch (Top)**
| Position | Name | Behavior |
|----------|------|----------|
| Up | REV | Grains play backwards |
| Center | BTH | Random direction per grain |
| Down | FWD | Grains play forwards |

**Hit Mode Switch (Bottom)**
| Position | Name | Behavior |
|----------|------|----------|
| Up | FRZ | Freeze playback on gate high |
| Center | SYNC | External clock sync with tap tempo |
| Down | TRIG | Trigger-only mode |

### Inputs

**Audio I/O (Standard Versio)**
- **In L**: Left audio input (R normalizes to L if unpatched)
- **In R**: Right audio input
- **Out L**: Left processed output
- **Out R**: Right processed output

**Control Inputs**
- **Hit**: Gate input (triggers >2V threshold)
- **Blend CV**: 0-5V, sums with knob
- **Pitch CV**: 0-5V, sums with knob
- **Chord CV**: 0-5V, sums with knob
- **Voice CV**: 0-5V, sums with knob
- **Verb CV**: 0-5V, sums with knob
- **Count CV**: 0-5V, sums with knob
- **Length CV**: 0-5V, sums with knob

### Voltage Specs
- CV inputs: 0V to 5V (all pots act as offsets)
- Hit input threshold: >2V
- Audio inputs: Clip around 16V peak-to-peak (±8V)
- Audio outputs: ±5V nominal

### Indicators
- **Chord LEDs**: Display current chord intervals (white = root voice)

## Chord Types (16 total)

The official manual names the chord bank but does not publish numeric
voicings. The interval/dyad entries below duplicate their interval across four
grain voices; triads double the root. This is an explicit app approximation.

| Index | Name | Intervals (semitones) |
|-------|------|----------------------|
| 0 | Unison | 0, 0, 0, 0 |
| 1 | Minor third | 0, 3, 0, 3 |
| 2 | Major third | 0, 4, 0, 4 |
| 3 | Fourth | 0, 5, 0, 5 |
| 4 | Tritone | 0, 6, 0, 6 |
| 5 | Fifth | 0, 7, 0, 7 |
| 6 | Minor triad | 0, 3, 7, 12 |
| 7 | Major triad | 0, 4, 7, 12 |
| 8 | Diminished seventh | 0, 3, 6, 9 |
| 9 | Half-diminished seventh | 0, 3, 6, 10 |
| 10 | Minor seventh | 0, 3, 7, 10 |
| 11 | Minor-major seventh | 0, 3, 7, 11 |
| 12 | Dominant seventh | 0, 4, 7, 10 |
| 13 | Major seventh | 0, 4, 7, 11 |
| 14 | Augmented major seventh | 0, 4, 8, 11 |
| 15 | Augmented triad with doubled root | 0, 4, 8, 12 |

## Granular Synthesis Theory

### Basic Concept
Granular synthesis breaks audio into small "grains" (typically 10ms-500ms) and reassembles them with:
- **Time stretching**: Independent of pitch
- **Pitch shifting**: Via playback speed change
- **Density**: Multiple overlapping grains
- **Position**: Where in the buffer to read from

### Grain Structure
```
       ┌────────────────────────────────────────┐
  1.0  │         ╱████████████╲                 │  Amplitude envelope
       │       ╱██████████████████╲             │  (typically Hanning)
  0.0  │─────╱████████████████████████╲─────────│
       └────────────────────────────────────────┘
       │ attack │      sustain      │ release │
```

### Pitch Shifting via Grains
Each grain plays back at a different rate:
```javascript
// Pitch ratio: 2^(semitones/12)
const pitchRatio = Math.pow(2, semitones / 12);
readPosition += pitchRatio; // Faster/slower playback
```

### Grain Scheduling
```
Time →
Grain 1: ████████████
Grain 2:      ████████████
Grain 3:           ████████████
Grain 4:                ████████████
         (overlap creates continuous texture)
```

## DSP Implementation

### Buffer Structure
```javascript
// Circular audio buffer (4 seconds at sample rate)
const bufferSize = sampleRate * 4;
const audioBuffer = new Float32Array(bufferSize);
let writeHead = 0;  // Current recording position
```

### Grain Object
```javascript
{
    active: true,
    position: 0,      // Current read position in buffer
    length: 0,        // Total grain length in samples
    elapsed: 0,       // Samples played so far
    pitch: 1.0,       // Playback rate
    direction: 1,     // 1 = forward, -1 = reverse
    pan: 0.5          // Stereo position
}
```

### Grain Envelope (Hanning Window)
```javascript
function grainEnvelope(phase) {
    // phase 0-1 through the grain
    return 0.5 * (1 - Math.cos(2 * Math.PI * phase));
}
```

### Pitch Shift Calculation
```javascript
// For each voice in chord
const chordIntervals = CHORDS[chordType];
const voicePitch = Math.pow(2, (pitchOffset * 12 + chordIntervals[voice]) / 12);
```

### Reverb Section
Simple shimmer reverb with pitch-shifted feedback:
```javascript
// Decay time from verb knob (first half)
// Shimmer intensity from verb knob (second half)
// Infinite mode when verb > 0.75
```

## Simplified Implementation

For this emulator, we'll implement:
1. **4-voice granular engine** (matching chord voices)
2. **16 chord types** with selectable root tracking
3. **Simple reverb** with shimmer option
4. **Three direction modes** (fwd/rev/both)
5. **Freeze mode** on gate high
6. **Basic sync mode** for grain timing

### Processing Flow
```
Audio In → Buffer → Grain Engine → Chord Voices → Mix → Reverb → Output
              ↑                         ↓
           Write Head              Pitch Shift
              ↑                         ↓
           Freeze Gate             Voice Select
```

## Parameter Mapping

### Pitch Knob
```javascript
// -1 to +1 octave (-12 to +12 semitones)
const pitchSemitones = (pitch - 0.5) * 24;
```

### Chord Knob
```javascript
// 16 chords, quantized
const chordIndex = Math.floor(chord * 16);
```

### Voice Knob
```javascript
// 4 voices (0-3)
const rootVoice = Math.floor(voice * 4);
```

### Verb Knob
```javascript
// First half: decay (0-0.5 maps to 0-1 decay)
// Second half: shimmer (0.5-1 adds shimmer)
const decay = Math.min(verb * 2, 1);
const shimmer = Math.max(0, (verb - 0.5) * 2);
const infinite = verb > 0.75;
```

### Count Knob
```javascript
// 0-32 grains (0 = silent, 32 = maximum density)
const grainCount = Math.floor(count * 32);
```

### Length Knob
```javascript
// 16ms to 4000ms (exponential scaling)
const lengthMs = 16 * Math.pow(250, length);
// at length=0: 16ms
// at length=1: 4000ms
```

## Sources
- [Granulita Versio Manual](https://manuals.noiseengineering.us/gv/)
- [Noise Engineering Product Page](https://noiseengineering.us/products/granulita-versio/)
- [ModularGrid](https://modulargrid.net/e/noise-engineering-granulita-versio)
- [World of Versio](https://noiseengineering.us/pages/world-of-versio/)
- [Granular Synthesis - Curtis Roads](https://mitpress.mit.edu/9780262681544/microsound/)

## Potential Improvements
- Add grain spray/jitter parameter
- Implement more sophisticated shimmer reverb
- Add grain position randomization
- Implement stereo grain panning
- Add more chord types

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/granulita.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Audit (2026-07-30)

### Confirmed and remediated

- Stereo input normalization used instantaneous right-channel amplitude, which
  replaced every near-zero right sample with an unrelated left sample. IN R now
  follows worklet cable lifecycle state; an unpatched IN R still normalizes from
  IN L.
- The output limiter had the same discontinuous 5 V transfer found in `verb`.
  Both channels now use the shared continuous `softLimitVoltage()` rail.
- `grains.filter(...)` allocated one temporary array per audio sample: 512
  allocations per 512-sample block, or approximately 48,000 arrays per second
  at 48 kHz. Active grains are now counted in the existing fixed pool loop with
  zero per-sample array allocations.
- The chord bank was replaced with the 16 harmonies in the official manual.
  Where the manual names an interval but does not publish a four-voice voicing,
  the app duplicates the interval across its four grain voices.
- Voice selection now recenters the complete chord around the selected note.
  For example, selecting the second voice of a minor seventh yields
  `[-3, 0, 4, 7]`, preserving the chord while that voice tracks the input.
- All seven CV ports now declare the documented 0-5 V contract.

### Hit-mode scheduling remediation

- The previous FRZ, SYNC, and TRIG branches all spawned the same simultaneous
  grain burst on a rising Hit edge, leaving normal FRZ/SYNC wet output silent.
- FRZ and SYNC now run a continuous overlap scheduler. The target active-grain
  count is implemented as `grain length / count` firing intervals, while Count
  0 remains silent.
- FRZ holds the stereo capture buffer under a high Hit gate but continues
  scheduling grains from the held material. Releasing Hit resumes capture.
- SYNC measures successive Hit rising edges and applies their period as a
  bounded scalar around a 500 ms reference to both grain window length and
  firing interval. It deliberately does not hard-align grain starts to clock
  edges, matching the official note that SYNC follows tempo but is not locked
  to the grid. Holding Hit for two seconds clears the learned period.
- TRIG alone remains edge-fired and emits a bounded burst, preserving precise
  trigger-driven playback.
- Exact firmware scaling is unpublished. The 0.125x..8x period scalar is an
  explicit utility approximation chosen to remain musical and bounded.

### Validation

- Focused tests distinguish all three modes, clock-scaling math, freeze/release
  capture behavior, chord/Voice mapping, all CV contracts, mono normalization,
  continuous rails, reset, finite buffers, and per-sample allocation safety.
- The strict 44.1/48/96 kHz by 128/512-sample matrix completed all 19 scenarios
  with finite output, stable buffer identities, no voltage flags, peaks at or
  below 5 V, and a worst observed advisory runtime of 925.1 microseconds/block.
- **Status**: complete for the documented inspired-by model. Exact proprietary
  firmware voicings and clock-scalar curves remain declared approximations.

### Primary sources added

- [Granulita Versio manual](https://manuals.noiseengineering.us/gv/) - Noise
  Engineering, updated 2026-07-13, accessed 2026-07-30. Supports voltage
  contracts, Hit threshold, chord order, Voice semantics, grain ranges,
  direction modes, and distinct FRZ/SYNC/TRIG behavior.
- [Granulita Versio product page](https://noiseengineering.us/products/granulita-versio/)
  - Noise Engineering, accessed 2026-07-30. Cross-checks the 16 harmonies,
  stereo platform, complete CV control, and mode descriptions.

## 2026-11-28 panel-width review

### Implementation Plan

The 10 HP rack capture and a Chromium trial at 8 HP established the layout baseline. Retain both grain mode menus and all seven full-size knobs. Place the seven CV inputs in their own jack bank beside the stereo and Hit jacks so their captions clear the lower rail. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 144 CSS px at 8 HP. Both Factory and plain skins kept all 21 controls and jack targets accessible, with 32 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 2 px apart and jack bodies 10 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Wrap the seven full-size knobs across three rows and preserve the grain menus and the stereo/CV patch field. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 21 targets at 8 HP. The closest painted knob edges measured 8 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.

## 2026-11-30 Implementation Plan for diffusion and wet headroom

The reference is release `8a8a42d`. Each diffuser writes `w = x + 0.5b`, where `b` is the delayed write, then outputs `b − x`. Its four-stage cascade at 48 kHz has up to 17.74 dB gain. Use the Schroeder output `b − 0.5w` with the existing state and delays. This gives `(z⁻ᴰ − 0.5)/(1 − 0.5z⁻ᴰ)`. Substituting only `b − 0.5x` leaves significant ripple. Check an impulse, gain at multiple phases and recovery on silence. [Schroeder allpass sections, Julius O. Smith](https://www.dsprelated.com/freebooks/pasp/Schroeder_Allpass_Sections.html)

At Count zero the wet path contains only the room tail. Single grains retain their Hann envelope and random stereo pan. Compare compensation based on grain overlap against the original `2/√N` scaling, which allows coherent copies to pile up even with Verb fully down. Choose a bounded, stereo-linked overlap calibration which changes continuously as grains enter or leave. Keep gain independent of the audio waveform, leave the dry mix and ±5 V safety rails alone, and calibrate the room send and return for the corrected diffusion. The former cascade added 14.7 dB broadband gain. Preserve the existing Hit modes, trigger and CV ranges, parameter IDs, patch schema, and cached audio on Freeze. The hardware manual describes level management but publishes no gain constants. [Noise Engineering, Granulita Versio manual](https://noiseengineering.us/manuals/granulita-versio/#signal-flow)

Use seeded 48 kHz stereo measurements at 128 frames. Check the reported 1.50 V peak sine with Blend 1, Count .66 and Verb .34 in TRIG, selecting and documenting a reproducible Hit cadence and sine frequency. Compare normal continuous density, a dense full-wet 5 V peak sine and a deliberately phase-aligned 32-grain case against the release. Record output RMS, unconstrained peak and time near the rails, preserve stereo pan and confirm the surviving tail decays after Count goes to zero. Include a reproducible low-density reference, focused module tests and the strict sample-rate/block-size matrix. Scope is the existing GRANULITA effect, its tests and these notes on the isolated `8a8a42d` worktree. No panel, patch or factory fixture changes.

### Calibration and results

The room now uses the unity Schroeder section for each of its four delays per channel. A unit impulse starts at −0.5, then returns 0.75, 0.375 and successively smaller echoes at multiples of the delay. Its total energy is 1. Increasing the final comb return from 1.5 to 3 restores 6.02 dB of room level after removing the measured 14.72 dB broadband boost. In the full-density sine fixture the sustained room contribution alone measured 0.474 V RMS, including the Verb amount.

The first four grains keep their original Hann level and pan. Above four, the denominator interpolates from `sqrt(overlap / 4)` towards the sum of the Hann windows when that sum is larger. The share increases linearly to 60% at 32 overlapping grains. A grain's occupancy fades in and out over half a millisecond so the gain is continuous through starts and finishes. This uses grain timing only. A quiet passage or a loud attack at the same grain positions receives the same gain, and both stereo channels receive the same coefficient. Simple count division gave up more normal-cloud level, while the old square-root law left large peaks. Densely filled, uncorrelated clouds are quieter. At maximum Count and Verb the test below produces 1.193 V RMS from 3.536 V RMS input. Deliberately coherent stereo-panned grains can still reach a rail.

All renders below used Node 22, 48 kHz, 128 frames, mono into the normalled stereo input, 220 Hz, Blend 1 and 3 s of audio, with the last 1.5 s measured. Grain randomness used a 32-bit LCG starting at `0x5119ef0d`. Trigger mode used 8 Hz hits held for 6 ms. The aligned case forced forward unison, 16 ms grains, the same read head, and pan 0.3. Stereo RMS uses the combined energy of both channels. Near-rail counts samples with absolute output at least 4.99 V. Arrows show release `8a8a42d` and the correction.

| Input and settings | Stereo RMS, V | Peak before final rail, V | Output samples near rail |
| --- | ---: | ---: | ---: |
| 1.50 V peak, TRIG, Count .66, Verb .34 | 0.901 → 0.675 | 4.105 → 2.971 | 0% → 0% |
| 3 V peak, default Count .5 and Verb .3 | 2.673 → 1.580 | 8.610 → 4.870 | 6.13% → 0% |
| 5 V peak, Count 1 and Verb 1 | 3.790 → 1.193 | 20.641 → 4.093 | 35.80% → 0% |
| 3 V peak, 32 aligned grains, Verb 0 | 4.603 → 3.151 | 24.052 → 6.421 | 74.83% → 18.21% |

The corrected default cloud had 0.644 V RMS left-minus-right signal and the triggered cloud had 0.334 V. A room-free steady two-grain render and a separate fully dry render each matched every released float32 output in both channels for 3 seconds. With 8 kHz audio, Count set to zero and a silent input after a one-second tone, the residual Verb .3 tail fell from 30.9 mV RMS during 128–384 ms to 0.407 µV during 2.816–3.072 s. The focused suite passes 70 cases. The strict audit passes 126 scenarios across 44.1, 48 and 96 kHz at 128 and 512 frames with stable buffers, finite output and no voltage flags. [GRANULITA regressions](../../tests/dsp/granulita.test.js)


## 2026-12-01 Hot-path allocation removal, NaN protection, Hann LUT, and denormal flushing

### Plan and results

Baseline reference is `3385884` on Apple M2 Max (Node v26.13.0, 48 kHz, 128 frames). `process()` allocated one `{ lengthSamples, intervalSamples, syncScale }` object 1–2× per sample via `getGranulitaGrainTiming()`, allocated a closure per grain spawn via `grains.find()`, computed `Math.cos` per active grain per sample and `16 * Math.pow(250, modLength)` per sample, left CV/param inputs unguarded against `NaN` (crashing `GRANULITA_CHORDS[chordIndex]` or `createLinearCircularReader`), and did not flush subnormal tails in the comb/allpass reverb filters.

Changes:
- Reused a preallocated `timingScratch` object via internal `computeGranulitaGrainTiming()` while preserving the exported `getGranulitaGrainTiming()` signature; replaced `grains.find()` with a plain loop.
- Guarded all params, CV inputs, Hit gate, and audio inputs with `Number.isFinite` fallbacks.
- Flushed values below `1e-24` to `0` in DC bias trackers, comb filters, and `processGranulitaDiffuser()`.
- Replaced per-grain `Math.cos` with a 1025-point linear-interpolated Hann LUT (`HANN_LUT`, max analytic error `< 2.5e-6`, −112 dB) and cached `grainLengthSamples` when `modLength` is unchanged.

Measured over 2,000 warmed 128-frame blocks at 48 kHz (seeded LCG grain schedule, `count = 0.85`, `verb = 0.45`, `hitMode = 1`):
- SYNC cloud steady-state: **99.7 → 54.9 µs/block (1.82× faster)**, `maxDiff = 3.576e-6`, `rmsDiff = 7.438e-7` (−122 dB).
- Added NaN-CV crash and subnormal flush regressions in `tests/audio/dsp-audit-fixes.test.js`; all 36 tests in `tests/dsp/granulita.test.js` and the strict `audit:dsp` matrix pass.
