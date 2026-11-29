# Digital Delay (dly)

## Hardware Reference
- **Based on**: [2hp Delay](https://www.twohp.com/modules/p/delay)
- **ModularGrid**: [2hp Delay](https://www.modulargrid.net/e/2hp-delay)

## Specifications

### Features
- Digital delay line with feedback
- Time range: 0ms to 1000ms
- CV modulation of all parameters
- Linear interpolation for smooth time modulation
- One-pole lowpass in feedback path (tape/analog character)

### Controls
- **Time**: Delay time (0-1 maps to 0ms-1000ms)
- **Feedback**: Repeat amount (0-0.99, approaches infinite at max)
- **Mix**: Dry/wet balance (0 = dry, 1 = wet)

### Inputs
- **Audio In**: Signal to delay (±5V)
- **Time CV**: 0-5 V is added to the knob; 5 V spans one normalized range
- **Feedback CV**: 0-5 V is added to the knob; 5 V spans one normalized range
- **Mix CV**: 0-5 V is added to the knob; 5 V spans one normalized range

### Outputs
- **Out**: Processed audio output (±5V)

### Indicators
- **Active LED**: Shows output level

## Delay Line Theory

### Digital Delay Basics
A digital delay line stores samples in a circular buffer and reads from a position behind the write pointer:

```
Write Index ───►┌───┬───┬───┬───┬───┬───┬───┬───┐
                │ n │n+1│n+2│n+3│n+4│n+5│n+6│n+7│
                └───┴───┴───┴───┴───┴───┴───┴───┘
                              ▲
Read Index ───────────────────┘ (delay = 3 samples)
```

### Fractional Delay and Interpolation
When delay time doesn't align to sample boundaries, **linear interpolation** prevents zipper noise:

```javascript
// Calculate fractional read position
const readIndexFloat = writeIndex - delaySamples;
const readIndexFloor = Math.floor(readIndexFloat);
const frac = readIndexFloat - readIndexFloor;

// Wrap indices into buffer
let idx0 = readIndexFloor % bufferSize;
let idx1 = (readIndexFloor + 1) % bufferSize;
if (idx0 < 0) idx0 += bufferSize;
if (idx1 < 0) idx1 += bufferSize;

// Linear interpolation
const delayedSample = buffer[idx0] * (1 - frac) + buffer[idx1] * frac;
```

### Why Interpolation Matters
- **Without**: Audible stepping artifacts when time changes
- **Linear**: Good quality, low CPU cost
- **Allpass**: Better for feedback loops (no gain distortion)
- **Lagrange/Sinc**: Higher quality, more CPU cost

## DSP Implementation

### Canonical Delay Structure
The correct order of operations:
1. **Read** from delay buffer (interpolated)
2. **Output** mix of dry input and wet delayed
3. **Filter** the feedback signal
4. **Write** input + filtered feedback to buffer

```javascript
// 1. Read with linear interpolation
const delayedSample = lerp(buffer[idx0], buffer[idx1], frac);

// 2. Output: dry/wet mix
out[i] = input * (1 - mix) + delayedSample * mix;

// 3. Filter feedback (one-pole lowpass)
dampState = dampState + dampCoeff * (delayedSample - dampState);

// 4. Write to buffer: input + damped feedback
buffer[writeIndex] = input + dampState * feedback;

// 5. Advance write position
writeIndex = (writeIndex + 1) % bufferSize;
```

### Feedback Path Lowpass
Simulates tape/analog delay character where high frequencies decay faster:

```javascript
// One-pole lowpass filter
// dampCoeff = 0.7 (0 = fully filtered, 1 = no filtering)
dampState = dampState + dampCoeff * (delayedSample - dampState);
```

### Buffer Sizing
```javascript
const MAX_DELAY_TIME = 1.0; // seconds
const bufferSize = Math.ceil(sampleRate * MAX_DELAY_TIME) + bufferSize;
```

## Delay Types Comparison

| Type | Character | Implementation |
|------|-----------|----------------|
| Digital | Clean, precise | Direct delay line |
| Tape | Warm, degrading | Lowpass in feedback + saturation |
| Analog (BBD) | Dark, lo-fi | Lowpass + noise + pitch wobble |
| Ping-pong | Stereo bouncing | Two delays, cross-feedback |

## Classic Delay Times

| Tempo (BPM) | 1/4 Note | 1/8 Note | 1/16 Note | Dotted 1/8 |
|-------------|----------|----------|-----------|------------|
| 60 | 1000ms | 500ms | 250ms | 750ms |
| 90 | 667ms | 333ms | 167ms | 500ms |
| 120 | 500ms | 250ms | 125ms | 375ms |
| 140 | 429ms | 214ms | 107ms | 321ms |

### Sweet Spots
| Effect | Time | Feedback | Mix |
|--------|------|----------|-----|
| Slapback | 0.1-0.15 | 0.2 | 0.5 |
| Echo | 0.3-0.5 | 0.4-0.6 | 0.4 |
| Dub | 0.4-0.6 | 0.7-0.9 | 0.5 |
| Ambient | 0.5-0.8 | 0.6-0.8 | 0.6 |

## DSP References
- [CCRMA: Delay-Line Interpolation](https://ccrma.stanford.edu/~jos/pasp/Delay_Line_Interpolation.html) - Julius O. Smith
- [DSPRelated: Delay Line Interpolation](https://www.dsprelated.com/freebooks/pasp/Delay_Line_Interpolation.html)
- [CCRMA: Effect Design Part 2](https://ccrma.stanford.edu/~dattorro/EffectDesignPart2.pdf) - Dattorro
- [Digital Delay Line - Wikipedia](https://en.wikipedia.org/wiki/Digital_delay_line)

## Hardware References
- [2hp Delay Product Page](https://www.twohp.com/modules/p/delay)
- [STK DelayL Class](https://ccrma.stanford.edu/software/stk/classstk_1_1DelayL.html)

## Potential Improvements
- Add tap tempo / clock sync input
- Implement ping-pong stereo mode
- Add tape saturation / wow & flutter
- Implement reverse delay mode
- Add freeze/infinite hold function
- Higher-order interpolation (Lagrange/sinc)

## Sources
- [2hp Delay](https://www.twohp.com/modules/p/delay)
- [ModularGrid - 2hp Delay](https://www.modulargrid.net/e/2hp-delay)
- [CCRMA Physical Audio Signal Processing](https://ccrma.stanford.edu/~jos/pasp/)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `out` (audio) measured -5.84..6.02 V against -5..5 V
- **After remediation**: Output and feedback write state use ±5 V soft rails; strict matrix peak is 4.93 V and the 500-block extreme-feedback test passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/dly.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30)

- **Primary-source correction**: the official 2hp manual specifies 10 Vpp
  audio and unipolar 0-5 V Time, Feedback, and Mix CV inputs whose voltages are
  added to the knob. The previous implementation divided CV by 10, so a full
  5 V signal covered only half the control range. All three now divide by 5 and
  explicitly declare `{ min: 0, max: 5, normal: 0 }`.
- **Sample-rate behavior**: the feedback low-pass previously used a fixed
  per-sample coefficient, changing its audible cutoff with sample rate. It now
  derives the coefficient from an 8 kHz target (bounded below Nyquist).
- **State/reset**: all four owned input buffers remain identity-stable and are
  cleared by reset alongside delay, damping, output, and LED state.
- **Discontinuity/behavior coverage**: focused tests exercise exact impulse
  timing, repeat decay, full-range CV modulation, dry/wet endpoints, continuous
  soft rails, feedback extremes, reset, LED, finite samples, and buffer
  identity. Linear fractional reading supports continuous LFO modulation;
  deliberate stepped delay-time changes retain the familiar pitch/jump
  behavior of a modulated delay rather than hiding it with latency.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512-sample matrix
  completed all seven scenarios with finite samples, stable buffers, no
  voltage flags, and peaks below 5 V.
- **Status**: complete for the documented 2hp-inspired contract.

### Primary source verification

- [2hp Delay product page](https://www.twohp.com/modules/p/delay) - 2hp,
  accessed 2026-07-30. Supports the nearly one-second range, CV over all
  parameters, and feedback-to-infinity behavior.
- [2hp Delay manual](https://www.twohp.com/s/Delay_Manual-9wbg.pdf) - 2hp,
  accessed 2026-07-30. Supports the 10 Vpp audio range and 0-5 V additive CV
  contracts for Time, Feedback, and Mix.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 8 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 10 px apart. Both colors passed the panel-boundary, collision and target-center checks.
