# Stereo Reverb (verb)

## Hardware Reference
- **Based on**: [2hp Verb](https://www.twohp.com/modules/p/verb)
- **Algorithm**: Freeverb (Schroeder-Moorer reverberator)
- **ModularGrid**: [2hp Verb](https://www.modulargrid.net/e/2hp-verb)

## Specifications

### Features
- Freeverb-based stereo reverb
- 8 parallel comb filters + 4 series allpass filters per channel
- Adjustable decay time and high-frequency damping
- Mono-to-stereo normalization
- Stereo spread via delay time offset

### Controls
- **Time**: Reverb decay length (0.7 - 0.98 feedback coefficient)
- **Damp**: High-frequency damping (0 = bright, 1 = dark)
- **Mix**: Dry/wet balance (0 = dry, 1 = wet)

### Inputs
- **Audio L**: Left audio input (±5V)
- **Audio R**: Right audio input (normalizes from L if unplugged)
- **Mix CV**: Mix modulation (±5V = ±0.5 range)

### Outputs
- **Out L**: Left processed output (±5V)
- **Out R**: Right processed output (±5V)

### Indicators
- **Active LED**: Shows output level

## Freeverb Algorithm Theory

### History
Freeverb was developed by "Jezar at Dreampoint" and became the standard open-source reverb algorithm. It's based on the **Schroeder-Moorer** reverberator architecture from the 1960s-70s.

### Architecture
```
                    ┌──────────────┐
                    │   Comb 1     │───┐
                    ├──────────────┤   │
                    │   Comb 2     │───┤
                    ├──────────────┤   │
Input ─────────────►│   Comb 3     │───┼───► Sum ───► Allpass 1
                    ├──────────────┤   │              │
                    │   Comb 4     │───┤              ▼
                    ├──────────────┤   │         Allpass 2
                    │   Comb 5     │───┤              │
                    ├──────────────┤   │              ▼
                    │   Comb 6     │───┤         Allpass 3
                    ├──────────────┤   │              │
                    │   Comb 7     │───┤              ▼
                    └──────────────┘   │         Allpass 4
                    │   Comb 8     │───┘              │
                    └──────────────┘                  ▼
                                                   Output
```

### Comb Filter Delay Times (44.1kHz)
| Filter | Left (samples) | Right (samples) |
|--------|----------------|-----------------|
| Comb 1 | 1116 | 1116 + 23 |
| Comb 2 | 1188 | 1188 + 23 |
| Comb 3 | 1277 | 1277 + 23 |
| Comb 4 | 1356 | 1356 + 23 |
| Comb 5 | 1422 | 1422 + 23 |
| Comb 6 | 1491 | 1491 + 23 |
| Comb 7 | 1557 | 1557 + 23 |
| Comb 8 | 1617 | 1617 + 23 |

### Allpass Delay Times (44.1kHz)
| Filter | Left (samples) | Right (samples) |
|--------|----------------|-----------------|
| AP 1 | 556 | 556 + 23 |
| AP 2 | 441 | 441 + 23 |
| AP 3 | 341 | 341 + 23 |
| AP 4 | 225 | 225 + 23 |

### Stereo Spread
Right channel delays are offset by 23 samples, creating subtle decorrelation that sounds like a wider stereo field.

## DSP Implementation

### Comb Filter with Damping
Each comb filter has an embedded lowpass in the feedback loop:

```javascript
// Read output from delay buffer
const output = buffer[index];

// Apply damping (one-pole lowpass on feedback)
filterStore = output * damp2 + filterStore * damp1;
// damp1 = damp * 0.4
// damp2 = 1 - damp1

// Write to buffer with feedback
buffer[index] = input + filterStore * feedback;

// Advance circular buffer
index = (index + 1) % bufferLength;
```

### Allpass Filter
Freeverb's "allpass" is actually a simplified version:

```javascript
// Read from buffer
const bufOut = buffer[index];

// Write: input + scaled buffer output
buffer[index] = input + bufOut * 0.5;

// Output: buffer output minus input
output = bufOut - input;

// Advance
index = (index + 1) % bufferLength;
```

### Parameter Mapping
```javascript
// Time (0-1) → feedback coefficient (0.7-0.98)
const feedback = 0.7 + time * 0.28;

// Damp (0-1) → damping coefficients
const damp1 = damp * 0.4;
const damp2 = 1 - damp1;
```

### Sample Rate Scaling
```javascript
const rateScale = sampleRate / 44100;
const scaledDelay = Math.floor(baseDelay * rateScale);
```

## Reverb Parameters

### Sweet Spots
| Sound | Time | Damp | Mix |
|-------|------|------|-----|
| Small Room | 0.2-0.3 | 0.6 | 0.3 |
| Medium Hall | 0.5-0.6 | 0.4 | 0.4 |
| Large Hall | 0.7-0.8 | 0.3 | 0.5 |
| Cathedral | 0.9+ | 0.2 | 0.6 |
| Plate | 0.6 | 0.7 | 0.5 |

### Damping Character
- **Low damp (bright)**: Air, shimmer, unnatural
- **Medium damp**: Natural room absorption
- **High damp (dark)**: Warm, vintage, padded room

## DSP References
- [DSPRelated: Freeverb](https://www.dsprelated.com/freebooks/pasp/Freeverb.html) - Julius O. Smith
- [Valhalla DSP: Schroeder Reverbs](https://valhalladsp.com/2009/05/30/schroeder-reverbs-the-forgotten-algorithm/)
- [Freeverb3 Tips](https://freeverb3-vst.sourceforge.io/tips/reverb.shtml)
- [NTNU gDSP: Freeverb](http://gdsp.hf.ntnu.no/lessons/6/39/)
- [Artificial Reverberation](https://www.dsprelated.com/freebooks/pasp/Artificial_Reverberation.html)

## Hardware References
- [2hp Verb Product Page](https://www.twohp.com/modules/p/verb)
- [Original Freeverb Source](https://github.com/sinshu/freeverb)

## Alternative Algorithms
| Algorithm | Character | Complexity |
|-----------|-----------|------------|
| Freeverb | Classic, clean | Low |
| Dattorro | Lush, modulated | Medium |
| FDN | Versatile, dense | Medium-High |
| Convolution | Realistic | High |
| Plate | Bright, diffuse | Medium |

## Potential Improvements
- Add pre-delay control
- Implement modulated delay lines (shimmer)
- Add size/room parameter
- Implement freeze function
- Add early reflections section
- Implement different reverb algorithms (Dattorro, FDN)

## Sources
- [2hp Verb](https://www.twohp.com/modules/p/verb)
- [ModularGrid - 2hp Verb](https://www.modulargrid.net/e/2hp-verb)
- [Schroeder, M. R. (1962) "Natural Sounding Artificial Reverberation"](https://www.aes.org/e-lib/browse.cfm?elib=343)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/verb.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Feedback Remediation (2026-07-30)

- A shared stereo patch exposed two discontinuities that generic range testing
  did not catch. The DSP treated every near-zero right-channel sample as an
  unpatched jack and substituted the left channel. With independently delayed
  inputs, this spliced unrelated left samples into every right-channel zero
  crossing. A deterministic render of the reported patch measured a worst
  adjacent-sample jump of about 1.80 V at the module output, compared with about
  0.20 V in the reverb-bypassed patch. With connection-aware normalization, the
  same render's worst jump fell to about 0.14 V.
- The hardware manual describes physical jack normalization: IN L feeds both
  outputs only when IN R is not patched. The app now receives input
  connect/disconnect lifecycle notifications from the worklet and normalizes by
  cable state, never by instantaneous sample amplitude.
- The former overload branch also jumped from an identity transfer at 5 V to
  `tanh(x / 5) * 5` immediately above 5 V. That discontinuous transfer is
  replaced by the shared continuous `softLimitVoltage()` rail.
- Focused regression targets: a connected right input retains its zero
  crossings, disconnecting it restores mono normalization, and a rising input
  sweep remains monotonic and continuous around +5 V.

### Source added

- [2hp Verb Manual](https://www.twohp.com/s/Verb_Manual.pdf)
  - 2hp, accessed 2026-07-30. Primary source for stereo jack behavior: IN L
    normalizes to both outputs only when IN R is absent, with 10 Vpp audio I/O.

## Implementation Plan for 2026-11-28

**Wet-path DC, then room voicing.** A +0.25 V constant into both channels at Time 1, Damp 0.5 and full wet produced about +4.39 V per output after settling. Reproduce with both signs, log the input to each comb, the early feed and the wet return, then follow the bias with silence. Compare blocking DC on injection with low-frequency damping inside the feedback loops. Choose the fix that removes persistent bias and keeps the measured bass decay and the first reflections closest to the saved patch. Verify the target at the final output and listen on *Last Train* and *Fracture 168* r1. [Baseline, windows and public evidence](../topics/dsp-upgrade-review.md#3-low-end-in-the-two-reverbs)

Treat adjustable musical Low Cut, pre-delay and stereo modulation as a second listening comparison. On an isolated snare, identify the first wet sample at zero and added pre-delay. On an impulse, integrate squared response backwards in octave bands and fit the section 5–25 dB below the start where it clears the noise floor. Record early arrivals, left/right decay and mono return. Listen for flutter and metallic repetition at the end of the tail. Keep pre-delay and modulation neutral for old patches. A longer diffuse room is useful only if the next kick remains distinct. [Schroeder, integrated decay measurement (1965)](https://labrosa.ee.columbia.edu/~dpwe/papers/Schro65-reverb.pdf)

### Implementation results, 2026-11-28

The wet input now rejects DC before the early taps and the late comb feed. At 48 kHz/128 frames the signed ±0.25 V, 10-second fixture measured ±0.000203 V mean, 0.000243 V RMS and a peak below 0.0008 V over the last two seconds at maximum Time. The original +4.39 V wet offset fell below the 2 mV acceptance threshold. The musical Low Cut starts at 0 Hz with an 8 Hz protection floor. Pre-delay covers 0–120 ms. In the 10 kHz impulse test the first left reflection moved from sample 110 to 510 with a 40 ms setting, with the following reflections delayed equally. The modulated read heads move only the late combs, reaching 1.2 ms excursion with quadrature stereo phase. The 78 strict-voltage scenarios and six 60-second stress runs passed. [Room timing, bass and feedback tests](../../tests/dsp/verb.test.js) · [Long-duration stress fixture](../experiments/effect-bus-stress.mjs)

### Non-finite excitation recovery, 2026-11-28

A single non-finite sample could poison the wet tank indefinitely. Treat non-finite input as 0 V before updating the new per-channel input filters; verify that a subsequent impulse excites both returns normally.

The stereo impulse recovery regression now passes after NaN on L and infinity on R. Both early and late wet paths receive the finite samples.

## Drum rooms · Implementation Plan (2026-11-28)

Lexicon describes the contributions of early reflections, size and diffusion in its PCM 80 spaces. Alesis describes its small programs for percussion and shows the parallel mixer hookup. These motivate an original short stereo room and a narrower, bandwidth-limited parallel return. Neither manufacturer specifies an algorithm called Pig Circuit. The 8 kHz cutoff and the 120–550 ms midband RT60 are design targets for this rack. [Lexicon PCM 80 manual](https://umlsrt.com/wp-content/uploads/Studio%20Documents/Lexicon_PCM80_Reverb.pdf) · [Alesis MicroVerb II manual](https://snw.lonningdal.no/alesis/microverb/Alesis%20Microverb%202%20Manual.PDF) · [Alesis MicroVerb 4, parallel routing](https://www.alesis.com/rscdn/981/documents/microverb4_manual.pdf)

Extend the existing 4 HP effect in place. A saved Mode switch adds Small and Dirty after the existing Hall at 0. Preserve all six knobs, stereo audio jacks, Mix CV, LED and Hall timing including 120 ms pre-delay. Use a sparse early-reflection cluster feeding a four-line unitary feedback delay network at host rate. Calibrate each delay's loop gain from the requested RT60. Give Dirty a darker, denser center with distinct left/right reflections. Slew controls over 8 ms, cap room pre-delay at 60 ms, high-pass tank excitation at 20–400 Hz and DC-block both wet returns at 10 Hz. Check stereo and mono impulses, onset, decay slope, bandwidth, automation and 60 s stability. [Julius O. Smith, feedback delay networks](https://www.dsprelated.com/freebooks/pasp/Feedback_Delay_Networks_FDN.html)

### Independent desk-path verification plan, 2026-11-28

Fit a Schroeder backward-integrated energy curve from −5 to −25 dB on each stereo impulse after an octave-band filter centered at 1 kHz. Compare Time endpoints at the default damping and both room modes. A pole inside every feedback pass can shorten the actual decay relative to the nominal loop gain. Measure octave transfer, mono fold-down, bypass and the first block following an inactive-room reset. Stress repeated mode changes, asymmetry, DC and quiet tails for 60 seconds without changing Hall recall.

## DSP Audit (2026-11-28)

At 48 kHz, each 1 V stereo-normalled impulse was filtered around 1 kHz with two band-pass sections (Q 1.414). Backward-integrated energy between −5 and −25 dB gives the extrapolated RT60. At maximum damping the first-order feedback loss shortened the left-channel 550 ms target to 419 ms in Small and 427 ms in Dirty. The revised feedback filter uses a second-order Butterworth response at 3.04–19 kHz. Its midband loses less energy per round trip. The shortest loop gains also account for the early-reflection cluster. Across both channels and three damping settings, the measured short, middle and long settings were 110–128, 296–358 and 514–556 ms. Interference between stereo modes produces a spread in narrowband estimates. Dirty's summed-channel response relative to Small measured 0.00 dB at 1 kHz, −0.20 at 4 kHz, −3.01 at 8 kHz, −10.00 at 12 kHz, and −19.14 at 16 kHz. [Schroeder and bandwidth fixture](../experiments/studio-bus-rooms.mjs)

A 4.99 V dry input originally returned 4.923 V in both new modes. The dry endpoint now passes the original sample, including after Mix automation settles. A malformed Mix CV sample is ignored in both sides of a mode crossfade. The 48 kHz/60-second stereo mode and automation run reached 3.732 V peak, passed the bipolar constant-input DC trials, produced zero subnormal samples and reached digital silence. Hall-only regression matched 1,128,704 pre-flagship stereo output samples at 44.1, 48 and 96 kHz. [Bus stress fixture](../experiments/studio-bus-stress.mjs) · [Focused regressions](../../tests/dsp/verb.test.js)

## 2026-11-29 panel spacing

### Implementation Plan

The v6 Chromium panel capture measured knob-body edges 4 px apart and jack bodies 4 px apart. The Factory skin adds a 1 px outer rim to knobs and output jacks. Try the shared row spacing first, preserving the control order and panel width. Check the bottom socket captions after the row reflows. Compare circular edge distances, including diagonal neighbors, in the Industrial light and dark themes. Check surrounding controls and captions, detect clipped or blocked targets, and retain the existing port and parameter IDs. [Panel styles](../../src/index.html)

Both Industrial captures retained 12 targets at 4 HP. The closest painted knob edges measured 8 px apart, and the closest jack edges measured 8 px apart. Both colors passed the panel-boundary, collision and target-center checks.
