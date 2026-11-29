# Flanger Module Research

## Overview

Flanger effect using very short modulated delay with feedback. Creates sweeping comb filter effect.

## References

- [DSPRelated - Flanging](https://www.dsprelated.com/freebooks/pasp/Flanging.html)
- [Stanford CCRMA - Flanger](https://ccrma.stanford.edu/~spencer/blog/2013/03/05/flanger/)
- [Wikipedia - Flanging](https://en.wikipedia.org/wiki/Flanging)

## Algorithm

Similar to chorus but with:
- Shorter delay (0.1-10ms vs 20-50ms for chorus)
- Higher feedback for resonance
- Creates harmonic comb filter notches

```
output = dry + delayLine[modulatedDelay] * wetMix
delayLine.write(input + output * feedback)
```

### Key Parameters
- **Rate**: LFO speed (0.01-2 Hz typical)
- **Depth**: Delay modulation amount
- **Delay**: Base delay (0.5-5ms)
- **Feedback**: Recirculation (-1 to 1, negative inverts)
- **Mix**: Dry/wet balance

### Flanger vs Chorus
- Flanger: <10ms delay, high feedback, comb filter
- Chorus: 20-60ms delay, low/no feedback, detuning

## DSP Implementation

```javascript
// Per sample:
const lfo = Math.sin(phase) * depth;
const delay = baseDelay + lfo; // in samples

const wet = readDelayInterpolated(delayLine, delay);
const output = dry + wet * wetMix;

// Write with feedback
delayLine.write(input + wet * feedback);

phase += 2 * Math.PI * rate / sampleRate;
```

### Feedback Polarity
Positive feedback emphasizes harmonics.
Negative feedback emphasizes odd harmonics (more hollow sound).

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Before remediation**: `outL` (audio) measured -5.41..5.46 V against -5..5 V; `outR` (audio) measured -5.63..5.59 V against -5..5 V
- **After remediation**: Output and delay-write state use ±5 V soft rails; strict matrix peak is 4.93 V and the 500-block extreme-feedback test passes.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/flanger.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Status**: confirmed contract and range findings are resolved; broader listening and characterization work remains tracked centrally.

## Individual Contract Audit (2026-07-30)

- **Defect found**: an unpatched In R remained silent instead of receiving the
  left source, so the 180-degree stereo modulation was unavailable in a normal
  one-cable patch. In R now uses cable lifecycle normalization; connected 0 V
  remains 0 V and disconnect restores the left normal.
- **Reset/coverage**: reset clears the stable input buffers as well as delay,
  LFO, output, and LED state. Focused tests exercise Rate, Depth, bipolar
  feedback endpoints, Mix, comb response, stereo normalization transitions,
  continuous rails, long feedback stability, reset, and finite buffers.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512 matrix
  completed nine scenarios with no errors or voltage flags, stable buffers, and
  a 4.926 V peak.
- **Status**: complete for the documented stereo flanger model.

## 2026-11-28 panel-width review

### Implementation Plan

The 6 HP rack capture and a Chromium trial at 4 HP established the layout baseline. Use a vertical row of four full-size knobs above the stereo pairs; Feedback and Mix remain separate controls. The existing controls, port IDs, voltage behavior and real-time processing remain the reference contract. Compare both skins at native size, including every knob and jack diameter, caption bounds and the complete patch field, then run the module and rack-contract tests. [Panel schema](../../docs/creating-modules.md#ui-schema)

Chromium measured 72 CSS px at 4 HP. Both Factory and plain skins kept all 8 controls and jack targets accessible, with 32 px knob faces and 24 px jacks as before. Text and controls fit within the panel without collisions. The focused module and contract run passed all 597 checks.

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 8 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
