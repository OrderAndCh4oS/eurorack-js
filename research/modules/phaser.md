# Phaser Module Research

## Overview

Phaser effect using cascaded allpass filters. Creates sweeping notches in frequency spectrum.

## References

- [Stanford CCRMA - Phasing with First-Order Allpass](https://ccrma.stanford.edu/realsimple/DelayVar/Phasing_First_Order_Allpass_Filters.html)
- [DSPRelated - Phasing](https://www.dsprelated.com/freebooks/pasp/Phasing_First_Order_Allpass_Filters.html)
- [WolfSound - Allpass Filter](https://thewolfsound.com/allpass-filter/)

## Algorithm

Chain of allpass filters whose pole frequency is modulated by LFO.
4 stages = 2 notches, 6 stages = 3 notches, etc.

### First-Order Allpass Filter
```
y[n] = a * x[n] + x[n-1] - a * y[n-1]
```
Where `a` controls the break frequency.

### Key Parameters
- **Rate**: LFO speed (0.1-5 Hz)
- **Depth**: Amount of frequency sweep
- **Feedback**: Recirculation for resonance
- **Stages**: Number of allpass stages (4, 6, 8)
- **Mix**: Dry/wet balance

## DSP Implementation

```javascript
// Per sample, for each allpass stage:
function allpass(x, state, coef) {
    const y = coef * x + state.x1 - coef * state.y1;
    state.x1 = x;
    state.y1 = y;
    return y;
}

// Modulate coefficient based on LFO
const lfo = Math.sin(phase) * depth;
const freq = baseFreq * Math.pow(2, lfo); // Exponential sweep
const coef = (1 - freq/sampleRate) / (1 + freq/sampleRate);

// Chain allpass stages
let wet = input;
for (let i = 0; i < stages; i++) {
    wet = allpass(wet, allpassStates[i], coef);
}

// Mix with feedback
output = dry + wet * mix;
feedbackSample = wet * feedback;
```

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `outL` (audio) measured -4.15..5.34 V against -5..5 V; `outR` (audio) measured -4.15..5.34 V against -5..5 V
- **After remediation**: Output and feedback state use ±5 V soft rails; strict matrix peak is 4.99 V and the 500-block extreme-feedback test passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/phaser.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30)

- **Defect found**: In R lacked the practical mono-to-stereo normal, leaving the
  right allpass chain silent for one-cable sources. Cable lifecycle state now
  distinguishes an unpatched input from connected silence and restores the
  normal on disconnect.
- **Reset/coverage**: reset now also clears both stable input buffers. Focused
  coverage exercises Rate, Depth, Feedback, Mix, six-stage allpass response,
  long high-feedback stability, stereo normalization transitions, continuous
  rails, LEDs, reset, and finite output.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512 matrix
  completed nine scenarios with no errors or voltage flags, stable buffers, and
  a 4.986 V peak.
- **Status**: complete for the documented six-stage stereo phaser model.

## 2026-11-28 panel-width review

### Implementation Plan

The 6 HP rack capture and a Chromium trial at 4 HP established the layout baseline. Use a vertical row of four full-size knobs above the stereo inputs and outputs, matching the adjacent compact stereo effects. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 72 CSS px at 4 HP. Both Factory and plain skins kept all 8 controls and jack targets accessible, with 32 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 8 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
