# Bitcrusher Module Research

## Implementation plan for the fractional rate clock, 2026-11-30

At 48 kHz, Rate 0.24 requests a 16.12-sample hold. Revision `8a8a42d` held every value for 17 samples, giving a 2,824 Hz clock. Resetting the counter on every capture discards the fraction that should determine when the next capture falls.

In the CRUSH effect on the main checkout, retain elapsed time in host samples and subtract one smoothed hold period on capture. The existing counter measures samples directly, so whole-number periods retain their exact capture indices. Fractional periods alternate between adjacent integer lengths. Both stereo channels sample together. Keep the rate mapping, 8 ms slew, quantizer, Tone filter, Mix, LED and input normals. This needs one subtraction per capture and no additional buffers. Phase accumulation is the same principle used to realize fractional clock frequencies in digital synthesis. [Analog Devices, *All About Direct Digital Synthesis*, 2004, accessed 2026-11-30](https://www.analog.com/en/resources/analog-dialogue/articles/all-about-direct-digital-synthesis.html)

Use a quantizer-aligned stereo ramp to verify exact capture indices across worklet blocks and after reset. Sweep between fractional settings to check the settled capture cadence. Run the focused CRUSH tests, the strict sample-rate/block-size voltage matrix, and the full test suite. Render the saved public library read-only to measure the change to existing sounds.

In one-second 48 kHz renders, rates 0.24, 0.30 and 0.36 averaged 16.11996, 19.90004 and 23.68016 samples per hold. The requested periods are 16.12, 19.90 and 23.68. Integer capture schedules, stereo alignment and reset passed, along with all 54 strict voltage scenarios. [Timing regressions](../../tests/dsp/crush.test.js)

## Implementation Plan for the November 2026 correction

Use symmetric rounding at quantizer midpoints in the `crush` effect. Equally loud opposite polarities must reach equally spaced, opposite output codes. At 2 bits test a centered ±1.25 V square at full mix on both channels. Preserve the sample-hold rate, the dry mix, input normals, rails and LED. [ECMAScript `Math.round` tie behavior](https://tc39.es/ecma262/#sec-math.round)

Validate on `main` with the focused stereo DSP tests, the strict voltage matrix and the full unit suite. The two public patches using CRUSH are Final Form and Obsidian 168.

## Overview

Lo-fi effect that reduces bit depth and sample rate for digital distortion/aliasing.

## References

- [Wikipedia - Bitcrusher](https://en.wikipedia.org/wiki/Bitcrusher)
- [ADSR - Building FX: Bitcrushing](https://www.adsrsounds.com/reaktor-tutorials/building-fx-part-vi-basic-bitcrushing/)
- [Perfect Circuit - Weird FX: Bitcrushers](https://www.perfectcircuit.com/signal/weird-fx-bitcrushers)

## Algorithm

Two main processes:
1. **Bit depth reduction**: Quantize to fewer amplitude levels
2. **Sample rate reduction**: Hold samples, skip updates

### Bit Depth Reduction
```javascript
// Reduce to N bits
const levels = Math.pow(2, bits);
const quantized = Math.sign(input) * Math.round(Math.abs(input) * levels / 2) / (levels / 2);
```

### Sample Rate Reduction
```javascript
// Advance one host sample and capture whenever a hold period has elapsed.
sampleCounter++;
if (sampleCounter >= rateReduction) {
    heldSample = input;
    sampleCounter -= rateReduction;
}
output = heldSample;
```

### Key Parameters
- **Bits**: Bit depth (2–16 bits)
- **Rate**: Sample rate reduction factor (1x-64x)
- **Mix**: Dry/wet balance

## DSP Implementation

```javascript
// Per sample:

// Sample rate reduction (sample-and-hold)
sampleCounter++;
if (sampleCounter >= rateReduction) {
    heldSample = input;
    sampleCounter -= rateReduction;
}

// Bit depth reduction
const halfLevels = Math.pow(2, bits) / 2;
const magnitude = Math.round(Math.abs(heldSample) / 5 * halfLevels);
const crushed = Math.sign(heldSample) * magnitude / halfLevels * 5;

// Mix
output = input * (1 - mix) + crushed * mix;
```

### Stereo
Can process L/R independently or linked.

### CV Control

The current compact app panel has no CV ports. Bits/Rate CV remain a possible
future extension rather than part of the implemented contract.

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/crush.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30)

- **Defects found**: In R did not normal from In L, so a one-cable patch
  produced only left-channel processing; the output also had no declared rail
  protection for over-range input. In R now follows cable lifecycle state and
  both outputs use the shared continuous +/-5 V soft rail.
- **Reset/coverage**: reset clears held samples, reduction phase, stable input
  buffers, outputs, and LED. Focused tests exercise 2-16-bit quantization,
  1x-64x sample holding, their combination, dry/wet endpoints, independent
  stereo, mono normalization/connect/disconnect, continuous rails, reset, LED,
  and finite full-buffer output.
- **Runtime/voltage result**: the strict 44.1/48/96 kHz by 128/512 matrix
  completed seven scenarios with no errors or voltage flags, stable buffers,
  and a 4.926 V peak.
- **Status**: complete for the current three-control bitcrusher contract.

## Implementation Plan for 2026-11-28

**Post-crush tone.** Record an 8-bit and a 12-bit snare and a slowly decaying metallic hit at full and reduced sample rate. Compare a one-pole and a two-pole low-pass after the hold and quantizer at matched passband level. Sweep a single sine through the reduced-rate Nyquist limit and identify the in-band reflected component separately from high-frequency images that a reconstruction filter can attenuate. On the drum stem listen for a defined attack followed by a darker tail. [Rossum SP-1200, filtered and direct output design](https://www.rossum-electro.com/products/sp-1200/)

Test symmetric quantizer midpoint codes through both channels with the new tone fully open, a dry impulse at Mix 0, and agent cutoff movement during a held sample. Use *Fracture 168* r1, *Obsidian 168* r3 and *Final Form* r1 at their original settings. Require the open endpoint to reproduce their prior wet samples. Choose cutoff law, pole count and smoothing based on what remains of the hit at 8 bits. [Current quantizer correction and comparison](../topics/dsp-upgrade-review.md#2-drum-programming-reconstruction-filtering-and-metallic-hits)

Use an exponential cutoff map and two cascaded low-pass poles after the quantizer. Interpolate the pole coefficient over 8 ms, reaching the exact passthrough at Tone 1. Compare Nyquist-alternating input and a low tone at matched voltage.

## DSP Audit (2026-11-28)

The wet return has two low-pass poles and the Tone control bypasses both at its clockwise endpoint. An alternating full-band test at 48 kHz falls below 10 mV at minimum Tone. Moving Mix with a held crushed code slews from the existing dry value. One-minute stereo runs at three sample rates stayed below 5 V and recovered to zero. Deliberate sample-rate and amplitude reduction retain their characteristic reflected components. [Focused assertions](../../tests/dsp/crush.test.js) · [One-minute fixtures](../experiments/performance-controls-stress.mjs)

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 14 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 8 targets at 4 HP. The closest painted knob edges measured 12 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
