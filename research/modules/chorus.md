# Chorus Module Research

## Overview

Chorus effect using modulated delay lines. Creates thickening/detuning by mixing dry signal with delayed, pitch-modulated copies.

## References

- [Stanford CCRMA - Chorus Effect](https://ccrma.stanford.edu/~jos/pasp/Chorus_Effect.html)
- [DSPRelated - Time-Varying Delay Effects](https://www.dsprelated.com/freebooks/pasp/Time_Varying_Delay_Effects.html)
- [JUCE dsp::Chorus](https://docs.juce.com/master/classdsp_1_1Chorus.html)

## Algorithm

Chorus = dry + modulated delayed copy (20-50ms delay range)

```
output = dry * dryMix + delayLine[modulatedDelay] * wetMix
```

### Key Parameters
- **Rate**: LFO speed (0.1-5 Hz typical)
- **Depth**: Amount of delay modulation (1-10ms)
- **Delay**: Base delay time (10-50ms)
- **Mix**: Dry/wet balance
- **Feedback**: Optional recirculation

### Stereo Implementation
Use two delay lines with LFOs 90° or 180° out of phase for stereo width.

## DSP Implementation

```javascript
// Per sample:
const lfoL = Math.sin(phase) * depth;
const lfoR = Math.sin(phase + stereoOffset) * depth;
const delayL = baseDelay + lfoL;
const delayR = baseDelay + lfoR;

outL = dry * dryMix + readDelay(delayLineL, delayL) * wetMix;
outR = dry * dryMix + readDelay(delayLineR, delayR) * wetMix;

phase += 2 * Math.PI * rate / sampleRate;
```

### Interpolation
Linear interpolation for fractional delay reads is sufficient for chorus.

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/chorus.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30)

- **Defect found**: a mono source patched only to In L produced no right wet
  channel, defeating the phase-offset stereo chorus. In R now normals from In L
  according to cable lifecycle state; connected silence/zero crossings remain
  authoritative and disconnect restores the normal.
- **Rail/reset remediation**: both outputs now use the shared continuous +/-5 V
  soft rail. Reset clears the identity-stable input buffers, both delay lines,
  write position, LFO, outputs, and LED.
- **Coverage/result**: focused tests characterize dry/wet endpoints, stereo
  decorrelation, Rate and Depth response, normalization/connect/disconnect,
  rail continuity, reset, finite buffers, and LED behavior. The strict
  44.1/48/96 kHz by 128/512 matrix completed seven scenarios with no errors or
  voltage flags, stable buffers, and a 4.926 V peak.
- **Status**: complete for the documented generic stereo-chorus model.

## 2026-11-28 panel-width review

### Implementation Plan

The 6 HP rack capture and a Chromium trial at 4 HP established the layout baseline. Rate, Depth and Mix can form a single accessible column above the existing left/right audio pairs. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 72 CSS px at 4 HP. Both Factory and plain skins kept all 7 controls and jack targets accessible, with 32 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 7 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
