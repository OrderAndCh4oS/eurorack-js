# Hi-Hat Synthesizer (hat)

## Resting voice plan (2026-11-30)

HAT keeps six oscillators, noise and the band-pass filter running between strikes. Pausing these would change the next cymbal attack. Hoist the six phase increments out of the sample loop because Sizzle is read once per block. Preserve the oscillator addition order, random sequence, filter and air histories, choke and model latching. Both signs of zero pass unchanged through the existing shaping function, so a silent sample can bypass its hyperbolic tangent. Compare the existing code and revision at 44.1/48/96 kHz with different idle lengths, model and Sizzle edits, and open/closed hits. Retain the change only when the sample comparison and local timing support it. [HAT signal path](../../src/js/modules/hat/index.js)

Both HAT models matched the previous Float32 outputs byte for byte over 15-second phrases at 44.1, 48 and 96 kHz, with open/closed hits, model changes and Sizzle automation. At 48 kHz/128, interleaved Node 22 medians on an M2 Max fell from 23.75 to 19.69 µs per idle block and 28.76 to 24.64 µs per active block in Classic. Metal fell from 25.92 to 20.45 µs idle and 28.46 to 25.72 µs active. All six strict-voltage configurations passed. [Paired timing and render fixture](../experiments/drum-resting-profile.mjs)

## Implementation Plan for the November 2026 correction

The `hat` voice needs bounded 32-bit noise and both input taps of its existing band-pass biquad. The previous generator reached infinity after about 1 ms. The missing negative input tap passed the resulting DC through every open hit. Retain two input history samples, clear them on reset, and exercise repeated open/closed hits at the Blend extremes. Preserve choking, Sizzle, the free-running oscillators, the LED and the ±5 V output. [Robert Bristow-Johnson, *Audio EQ Cookbook*, band-pass filters](https://www.w3.org/TR/audio-eq-cookbook/)

Run the focused drum tests, strict voltage matrix and full unit suite on `main`. Fifteen public patches use HAT and provide mix-level comparisons.

## Hardware Reference
- **Based on**: [2hp Hat](https://www.twohp.com/modules/p/hat)
- **Classic Reference**: Roland TR-808 Hi-Hat/Cymbal
- **ModularGrid**: [2hp Hat](https://www.modulargrid.net/e/2hp-hat)

## Specifications

### Features
- 6 square wave oscillators at inharmonic ratios
- Bandpass filtering for metallic character
- Separate open and closed hat triggers
- Closed hat chokes open hat
- Sizzle control for frequency tuning
- Blend control for metallic vs noise mix

### Controls
- **Decay**: Envelope length (Open: 100-800ms, Closed: 10-80ms)
- **Sizzle**: Oscillator/filter frequency multiplier (0.5x - 2x)
- **Blend**: Mix between metallic oscillators and noise

### Inputs
- **Open Trigger**: Starts open hi-hat (long decay)
- **Closed Trigger**: Starts closed hi-hat (short decay, chokes open)

### Outputs
- **Out**: Audio output (±5V)

### Indicators
- **Active LED**: Shows envelope level

## TR-808 Hi-Hat Theory

### Oscillator Phase: Free-Running (NOT Reset)

**Critical difference from kick/snare**: Hi-hat oscillators should be FREE-RUNNING, not phase-reset on trigger.

The 808's 6 square wave oscillators run continuously. The trigger only opens the VCA/envelope - it does NOT reset oscillator phases. This is intentional:

From [Mod Wiggler - Synthesizing 808 Hi-Hats](https://www.modwiggler.com/forum/viewtopic.php?t=120280):
> "The high hat sample is constantly playing in loop and that when the sound is triggered an envelope is applied to the looped sample. Therefore, the hi hat sounds different each time it is triggered."
> "Because the oscillators are free-running, each triggered hit sounds slightly different."

**Why free-running works for hi-hats but not kicks:**

| Aspect | Kick/Snare | Hi-Hat |
|--------|------------|--------|
| Oscillators | 1 (tonal) | 6 (inharmonic noise) |
| Goal | Identical hits | Natural variation |
| Phase reset | Yes | No |
| Reasoning | Consistent punch | Metallic shimmer varies |

The 6 inharmonic oscillators already create complex, noise-like timbres. Capturing them at random phase relationships adds organic variation that makes the hi-hat sound more natural and less "machine-like."

```javascript
// On trigger - do NOT reset oscillator phases
if (trigOpen >= 1 && lastTrigOpen < 1) {
    // oscPhases NOT reset - intentionally free-running
    ampEnv = 1;
    isOpen = true;
}
```

### Why 6 Square Wave Oscillators?
The metallic, shimmering sound of cymbals comes from **inharmonic spectra** - frequencies that are not simple integer multiples. The 808 achieves this by mixing six square waves at carefully chosen non-harmonic frequencies.

### Original 808 Frequencies
| Oscillator | Frequency | Note Equivalent |
|------------|-----------|-----------------|
| 1 | 800 Hz | G5 +35¢ |
| 2 | 540 Hz | C#5 -45¢ |
| 3 | 522.7 Hz | C5 -2¢ |
| 4 | 369.6 Hz | F#4 -2¢ |
| 5 | 304.4 Hz | D#4 -38¢ |
| 6 | 205.3 Hz | G#3 -20¢ |

### Our Implementation Frequencies
Simplified non-harmonic ratios:
```javascript
const baseFreqs = [205, 295, 370, 523, 620, 840];
```

### Signal Path
```
┌─────────────────────────────────────────────┐
│  6× Square Wave Oscillators                 │
│  (inharmonic frequencies)                   │
└──────────────────┬──────────────────────────┘
                   │
                   ▼
┌──────────────────┴──────────────────────────┐
│              Mixer + Noise                  │
│        (blend controls ratio)               │
└──────────────────┬──────────────────────────┘
                   │
                   ▼
┌──────────────────┴──────────────────────────┐
│           Bandpass Filter                   │
│        (4-12kHz, sizzle tuned)             │
└──────────────────┬──────────────────────────┘
                   │
                   ▼
┌──────────────────┴──────────────────────────┐
│              VCA + Envelope                 │
│     (Open: 100-800ms, Closed: 10-80ms)     │
└──────────────────┬──────────────────────────┘
                   │
                   ▼
                Output
```

## DSP Implementation

### 6 Square Wave Oscillators
```javascript
// Non-harmonic base frequencies
const baseFreqs = [205, 295, 370, 523, 620, 840];

// Sizzle affects frequency multiplier
const freqMult = 0.5 + sizzleParam * 1.5;  // 0.5x to 2x

// Generate 6 oscillators
let metallic = 0;
for (let o = 0; o < 6; o++) {
    const freq = baseFreqs[o] * freqMult;
    oscPhases[o] += freq / sampleRate;
    if (oscPhases[o] > 1) oscPhases[o] -= 1;

    // Square wave
    metallic += oscPhases[o] < 0.5 ? 1 : -1;
}
metallic /= 6;  // Normalize
```

### Noise Blending
```javascript
// LCG white noise
noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
const noise = ((noiseState >>> 16) / 32768 - 1);

// Blend metallic oscillators with noise
const input = metallic * (1 - blendParam * 0.5) + noise * blendParam;
```

### Bandpass Filter
```javascript
// Sizzle-tuned bandpass (4kHz to 12kHz)
const bpFreq = 4000 + sizzleParam * 8000;
const bpQ = 2 + sizzleParam * 4;

// Biquad coefficients
const w0 = (2 * Math.PI * bpFreq) / sampleRate;
const alpha = Math.sin(w0) / (2 * bpQ);
const b0 = alpha;
const a1 = -2 * Math.cos(w0);
const a2 = 1 - alpha;
const norm = 1 + alpha;

// Apply filter
const filtered = (b0 * (input - twoSamplesAgo) - a1 * bpState1 - a2 * bpState2) / norm;
twoSamplesAgo = previousInput;
previousInput = input;
bpState2 = bpState1;
bpState1 = filtered;
```

### Open vs Closed Envelopes
```javascript
// Open hat trigger
if (trigOpen >= 1 && lastTrigOpen < 1) {
    ampEnv = 1;
    isOpen = true;
    const decayMs = 100 + decayParam * 700;  // 100-800ms
    decayRate = Math.exp(-4.5 / decaySamples);
}

// Closed hat trigger (also chokes open)
if (trigClosed >= 1 && lastTrigClosed < 1) {
    ampEnv = 1;
    isOpen = false;
    const decayMs = 10 + decayParam * 70;    // 10-80ms
    decayRate = Math.exp(-4.5 / decaySamples);
}
```

### Choke Mechanism
When closed trigger fires, it:
1. Resets the envelope to 1
2. Sets `isOpen = false`
3. Switches to short decay rate
4. Immediately cuts off any sustaining open hat

## Classic Hi-Hat Parameters

### Sweet Spots
| Sound | Decay | Sizzle | Blend |
|-------|-------|--------|-------|
| 808 Closed | 0.2 | 0.5 | 0.3 |
| 808 Open | 0.6 | 0.5 | 0.3 |
| Bright/Fizzy | 0.4 | 0.9 | 0.6 |
| Dark/Muted | 0.3 | 0.2 | 0.2 |
| Noisy | 0.5 | 0.5 | 0.9 |

### Typical Decay Times
| Type | 808 Original | Our Range |
|------|--------------|-----------|
| Closed | ~50ms | 10-80ms |
| Open | 90-600ms | 100-800ms |

## DSP References
- [Baratatronix: 808 Cymbal & Hi-Hat](https://www.baratatronix.com/blog/cascadia-808-cymbal-hi-hat-synthesis)
- [Sound On Sound: Practical Cymbal Synthesis](https://www.soundonsound.com/techniques/practical-cymbal-synthesis)
- [Sound On Sound: Realistic Cymbals](https://www.soundonsound.com/techniques/synthesizing-realistic-cymbals)
- [McGill Percussion Synthesis](https://cim.mcgill.ca/~clark/nordmodularbook/nm_percussion.html)

## Alternative Approaches
- **FM Synthesis**: Using 2 operators instead of 6 oscillators
- **Ring Modulation**: Korg KR-55 style (4 pairs of ring-modulated squares)
- **Physical Modeling**: Simulating cymbal modes and resonances

## Potential Improvements
- Add tunable oscillator frequencies
- Implement ring modulation mode
- Add accent input for velocity
- Separate open/closed outputs
- Add cymbal/ride mode (longer decay + different frequencies)

## Sources
- [2hp Hat Product Page](https://www.twohp.com/modules/p/hat)
- [ModularGrid - 2hp Hat](https://www.modulargrid.net/e/2hp-hat)
- [TR-808 Service Manual](https://www.synthxl.com/wp-content/uploads/2018/04/Roland-TR-808-Service-Manual.pdf)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/hat.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30, complete)

- Open and closed triggers are evaluated independently at each sample. When they
  coincide, the closed trigger intentionally runs last and owns the envelope,
  guaranteeing the documented choke rather than an order-dependent open tail.
- The six metallic oscillators remain free-running between hits. The
  sizzle-tuned resonator is capped at 45% of sample rate, preserving the
  4-12kHz target where available without tuning beyond Nyquist at lower rates.
- Non-finite controls recover to their panel defaults. Reset now restores the
  seeded noise generator in addition to phases, envelope, filter, triggers,
  buffers, and LED, so post-reset renders are deterministic.
- Focused and module-contract validation passes simultaneous-trigger priority,
  open/closed decay, choke, Decay/Sizzle/Blend, spectral activity, rails, finite
  recovery, LED, full-buffer, and reset assertions.
- The strict 44.1/48/96kHz by 128/512 matrix completes seven scenarios with
  finite output, zero voltage flags, stable buffers, and maximum Node
  diagnostic time below 0.183ms per block.

## Implementation Plan for 2026-11-28

**Measured metallic foldback.** On `f9ef573`, set Sizzle and Decay to 1 and Blend to 0. At 48 kHz the highest of the six oscillator frequencies is 1,680 Hz. Its 21st partial at 35,280 Hz folds to **12,720 Hz**, a frequency absent from all six ideal below-Nyquist odd-harmonic series. The current band-pass output measured 0.0068052 peak there versus 0.0284225 at the legal seventh harmonic, 11,760 Hz. The folded line is **−12.42 dB relative to that nearby line**. One second of pre-roll settled the filter. A one-second coherent analysis of the following open hit undoes the known envelope and output saturation to isolate the metallic path. These values describe this bright isolated setting. [Reproduce with Node](../experiments/hat-foldback.mjs) · [Current HAT](../../src/js/modules/hat/index.js)

Compare two corrected square edges per oscillator against additive band-limited squares at the same pitches. Use the same band-pass, envelope and gain initially, then audition a separate two-stage decay and brighter velocity response. Record improvement at the named spur alongside level of the legal 11,760 Hz line to detect over-darkening. Listen to open/closed interplay with seeded air and *Fracture 168* r1, including simultaneous edges, a zero-velocity closed choke and a retrigger one sample across a block boundary. The original cymbal circuit informs oscillator excitation and filtering. Preserve the existing HAT model and 3 HP footprint. [Werner, Abel & Smith, TR-808 cymbal model (2014)](https://pureadmin.qub.ac.uk/ws/portalfiles/portal/125044847/tr_808_cymbal_a_physically_informed_circuit_bendable_digital.pdf) · [Välimäki, Pekonen & Nam, polynomial edge corrections (2012)](https://research.aalto.fi/en/publications/perceptually-informed-synthesis-of-bandlimited-classical-waveform/)

**Listening pair at a published setting.** Run `node research/experiments/hat-listening-pair.mjs <output-directory>` on the reviewed revision. It renders *Fracture 168* r1's clock, saved hat lanes and Sizzle 0.74, Blend 0.56, Decay 0.24 for 32 steps with the tail included. Listen to the closed ticks and the last open/closed exchange. A contains the shipping HAT. B replaces only its six square sources with the sum of their legal odd harmonics. Both use identical noise, envelopes, filter and waveshaper. An independent control render with the original squares matched **all 192,000** shipping samples exactly. B needed **+0.017 dB** to match whole-phrase RMS. The RMS of the difference between the encoded versions was 20.35 dB below A. That measures waveform change across this isolated performance. Audibility in the full mix and listener preference remain open. [Listening-pair generator](../experiments/hat-listening-pair.mjs) · [Published rack](https://eurorackjs.orderandchaos.xyz/patches/01M8EHBF8R556F8MV9TK3VGDKR)

## DSP Audit (2026-11-28)

Metal applies PolyBLEP at both edges of each free-running square, adds a high-passed air path and mixes a fast attack decay with a velocity-dependent tail. In the isolated full-Sizzle fixture the 12,720 Hz spur fell from 0.006805 to 0.000685, while the legal 11,760 Hz partial changed from 0.028423 to 0.023188. The spur relative to the legal line improved by 18.17 dB, from −12.42 to −30.59 dBc. Run the measurement with and without its `metal` argument. [Foldback fixture](../experiments/hat-foldback.mjs)

Four open strikes per second at default settings, 48 kHz, produced 0.039/0.087/0.212 V RMS for 2.5/5/10 V. A zero-velocity closed event immediately silences an open tail, including across blocks. Switch changes apply to the next hit. The Classic model matched all saved public hat stems across eight-second excerpts, including the noise sequence. On Fracture 168 r1 Metal required +2.82 dB to match Classic at phrase RMS. The 3 HP panel retained all controls and jacks in Chromium. Human preference remains pending. [Reproduce the audition files](../experiments/drum-model-audition.mjs)

### Sidebar insertion, 28 November 2026

A freshly inserted HAT should play Metal on the first trigger. Use a host insertion setting of `model: 1`. Changing the DSP or patch default would reinterpret old v3 shares and compact Patch Script sources. Verify the sidebar switch, saved parameters, explicit Classic insertion, copying and reloading an old patch, and formatted script round trips. Audio processing and gate timing use the existing model selector.

The sidebar click regression verifies the rendered switch and live DSP mirror, and save, import, paste and Patch Script round trips retain the chosen model. See [drum insertion tests](../../tests/app/drum-insertion.test.js).

## Control spacing review, 2026-11-29

Arrange the four patch points vertically or staggered within 3 HP and inspect the space beneath the Model switch. Compare Industrial light and dark against release `1b3c5e7` at native size.

At 3 HP the closest gap between jack rims went from 0.50 to 12.00 CSS pixels. [Rack comparison](../topics/panel-layout-audit.md#industrial-knob-spacing)
