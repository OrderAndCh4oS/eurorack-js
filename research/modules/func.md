# Maths Module Research

## Overview

Based on: Make Noise MATHS
A dual function generator / analog computer for generating envelopes, LFOs, slew, and complex CV.

## References

- [Make Noise MATHS Official](https://www.makenoisemusic.com/modules/maths/)
- [MATHS Manual PDF](https://www.makenoisemusic.com/wp-content/uploads/2024/03/MATHSmanual2013.pdf)
- [ModularGrid - Make Noise Maths](https://modulargrid.net/e/make-noise-maths--)
- [Ali Jamieson - Maths for Beginners](https://alijamieson.co.uk/2016/11/02/make-noise-maths-beginners/)

## Original Module Specifications

- **HP:** 20
- **Power:** 60mA @ +12V, 50mA @ -12V
- **Price:** ~$290

## Original Architecture

MATHS has 4 channels:

### Channels 1 & 4 - Function Generators
- Rise knob (time for voltage to go from 0 to peak)
- Fall knob (time for voltage to decay from peak to 0)
- Vari-Response knob (curve shape: logarithmic → linear → exponential)
- Cycle button (enables self-cycling for LFO/VCO mode)
- Signal IN (for slew/lag/portamento)
- Trigger IN (triggers envelope)
- Fall CV IN (+/-8V modulates fall time)
- Cycle IN (gate input to enable cycling)
- Variable OUT (processed signal, 0-8V cycling, +/-10V with input)
- Unity OUT (unattenuated output, NOT on SUM/OR bus)
- EOR (End of Rise) - CH.1 only, gate output
- EOC (End of Cycle) - CH.4 only, gate output

### Channels 2 & 3 - Attenuverters
- Attenuverter knob
- Signal IN (normalized to +10V for CH.2, +5V for CH.3)
- Output to SUM/OR bus only (no dedicated output)

### Mix Bus Outputs
- SUM: Sum of all 4 channels (+/-10V)
- INV: Inverted SUM (+/-10V)
- OR: Analog OR of all 4 channels (0-10V)

## Timing Range

- Slowest: 25 minutes (Rise+Fall full CW with CV)
- Fastest: 1kHz (audio rate)

## Response Curves

Vari-Response control shapes Rise/Fall curves:
- **Logarithmic** (CCW): Slow curve, good for portamento
- **Linear** (center): Straight line, triangle LFO
- **Exponential** (CW): Fast/punchy, percussive envelopes

## Simplified Implementation: FUNC

Given Maths is 20HP with complex routing, we'll implement a simplified **FUNC** (Function Generator) module based on Make Noise Function (single channel Maths):

### FUNC Module Design (8HP)

**Knobs:**
- Rise (0.5ms to 10s)
- Fall (0.5ms to 10s)
- Curve (log → linear → exp)

**Switches:**
- Cycle (off/on)

**Inputs:**
- In (signal input for slew/envelope following)
- Trig (trigger input)
- RiseCV (rise time CV)
- FallCV (fall time CV)
- CycleCV (gate to enable cycling)

**Outputs:**
- Out (function output, 0-10V)
- Inv (inverted, 10-0V)
- EOR (end of rise gate)
- EOC (end of cycle gate)

**LED:**
- Level indicator (follows output)

## DSP Algorithm

### Function Generator Core

```javascript
// State
let phase = 0;        // 0 = idle, 0-0.5 = rising, 0.5-1 = falling
let output = 0;
let rising = false;

// On trigger or cycle restart:
phase = 0;
rising = true;

// Per sample:
if (rising) {
    // Calculate rise increment based on rise time
    const riseTime = baseRise * Math.pow(2, riseCV);
    const riseInc = 1 / (riseTime * sampleRate * 2); // *2 because rise is half cycle
    phase += riseInc;

    if (phase >= 0.5) {
        phase = 0.5;
        rising = false;
        // Trigger EOR
    }
} else if (phase > 0) {
    // Falling
    const fallTime = baseFall * Math.pow(2, fallCV);
    const fallInc = 1 / (fallTime * sampleRate * 2);
    phase += fallInc;

    if (phase >= 1) {
        phase = 0;
        // Trigger EOC
        if (cycling) {
            phase = 0;
            rising = true;
        }
    }
}

// Apply curve shaping
let shaped;
if (rising) {
    // 0 to 0.5 → 0 to 1
    const t = phase * 2;
    shaped = applyCurve(t, curve);
} else {
    // 0.5 to 1 → 1 to 0
    const t = (phase - 0.5) * 2;
    shaped = 1 - applyCurve(t, curve);
}

output = shaped * 10; // 0-10V
```

### Curve Shaping

```javascript
function applyCurve(t, curve) {
    // curve: 0 = log, 0.5 = linear, 1 = exp
    if (curve < 0.5) {
        // Logarithmic (slow start, fast end)
        const logAmount = (0.5 - curve) * 2; // 0-1
        const logT = Math.pow(t, 0.3 + (1 - logAmount) * 0.7);
        return t * (1 - logAmount) + logT * logAmount;
    } else {
        // Exponential (fast start, slow end)
        const expAmount = (curve - 0.5) * 2; // 0-1
        const expT = Math.pow(t, 1 + expAmount * 3);
        return t * (1 - expAmount) + expT * expAmount;
    }
}
```

### Slew Limiter Mode

When a signal cable is patched to IN, cable state selects slew mode even when
the instantaneous voltage is 0V. In slew mode Trigger and Cycle are ignored:

```javascript
const target = clamp(input, 0, 10);
const diff = target - output;

if (diff > 0) {
    // Rising - use rise rate
    const maxChange = 10 / (riseTime * sampleRate);
    output += Math.min(diff, maxChange);
} else {
    // Falling - use fall rate
    const maxChange = 10 / (fallTime * sampleRate);
    output += Math.max(diff, -maxChange);
}
```

## Voltage Standards

- **Output:** 0-10V (unipolar CV)
- **Inverted Output:** 10V - output
- **EOR/EOC:** 0V/10V gates (5ms pulse width)
- **CV Inputs:** +/-5V modulates time exponentially
- **Cycle Input:** >2.5V enables cycling

## Test Cases

1. **Trigger response:** Output rises then falls on trigger
2. **Rise time:** Verify timing accuracy across range
3. **Fall time:** Verify timing accuracy across range
4. **Curve shapes:** Log/linear/exp produce different shapes
5. **Cycle mode:** Self-triggers at EOC
6. **EOR gate:** Fires at peak
7. **EOC gate:** Fires at end
8. **Slew mode:** Smoothly follows input
9. **CV modulation:** Rise/Fall CV affects timing
10. **Cycle CV:** Gate input enables/disables cycling

## Patch Ideas

### Basic Envelope
- Trigger from gate
- Out to VCA CV
- Adjust Rise/Fall for attack/release

### LFO
- Enable Cycle
- Adjust Rise/Fall for rate and shape
- Use Curve for waveform (triangle → saw)

### Portamento/Glide
- Patch V/Oct through In
- Set Rise/Fall equal for symmetric glide
- Out to VCO V/Oct

### Envelope Following
- Patch audio to In
- Short Rise, longer Fall
- Out follows amplitude

### Ping-Pong / Complex Functions
- Patch EOC back to Trig of another FUNC
- Chain function generators for complex shapes

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `inv` (cv) measured 0.00..10.00 V against -5..5 V; `out` (cv) measured 0.10..10.00 V against -5..5 V
- **After remediation**: Function and inverted outputs now declare 0..10 V; strict matrix passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/func.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30, complete)

- Slew mode now follows actual In cable state. Previously mode selection used
  `abs(input) > 0.1V`, so a patched 0V signal silently switched into envelope/
  cycle mode and negative or small CV could change the module's operating mode.
- The utility adaptation defines In as 0-10V/0V normal and clamps its slew
  target to the unipolar output domain. When In is connected it owns the
  function and Trigger/Cycle are ignored; disconnect returns to generated mode.
- The envelope is explicitly non-retriggerable during both Rise and Fall.
  Previously a trigger during Fall reset phase to zero, causing a measured
  upward/downward discontinuity instead of completing the active function.
- EOR and EOC now emit exactly 5ms at every sample rate. Their event samples
  were formerly added on top of a full counter, producing 5ms plus one sample.
- Rise/Fall/Curve/Cycle and all CV/gate samples have bounded finite fallbacks.
  All five inputs declare exact normals/ranges and all four outputs declare
  0-10V.
- Reset clears modes, phases, edge/pulse state, LEDs, and every stable buffer in
  place while preserving the current cable-ownership mode.
- Focused and module-contract validation passes 53 assertions across every
  control/CV/mode, trigger/cycle transitions, exact EOR/EOC width, slew cable
  state and targets, finite recovery, complement, rails, and reset.
- The strict 44.1/48/96kHz by 128/512 matrix completes nine scenarios with
  finite output, zero voltage flags, stable buffers, exact 10.000V peaks, and a
  maximum Node diagnostic time below 0.219ms per block.

## 2026-11-28 panel-width review

### Implementation Plan

The 8 HP rack capture and a Chromium trial at 6 HP established the layout baseline. Keep Rise, Fall and Curve in one row above Cycle. The four output jacks and three modulation jacks keep separate rows. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 108 CSS px at 6 HP. Both Factory and plain skins kept all 13 controls and jack targets accessible, with 28 px knob faces and 20 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 4 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Give the input and output jacks their own banks so reflowing the three knobs and four outputs cannot push the cycle jack below the rail. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 13 targets at 6 HP. The closest painted knob edges measured 8 px apart, and the closest jack edges measured 10 px apart. Both colors passed the panel-boundary, collision and target-center checks.
