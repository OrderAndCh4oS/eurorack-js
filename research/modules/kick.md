# Kick Drum Synthesizer (kick)

## Hardware Reference
- **Based on**: [2hp Kick](https://www.twohp.com/modules/p/kick)
- **Classic Reference**: Roland TR-808 Bass Drum
- **ModularGrid**: [2hp Kick](https://www.modulargrid.net/e/2hp-kick)

## Specifications

### Features
- Sine oscillator with pitch envelope sweep
- Exponential amplitude envelope
- Soft clipping for harmonic content
- 1V/Oct pitch tracking
- CV modulation over all parameters

### Controls
- **Pitch**: Base frequency (30Hz - 150Hz)
- **Decay**: Envelope length (20ms - 500ms)
- **Tone**: Soft clipping/distortion amount

### Inputs
- **Trigger**: Starts drum sound (≥1V rising edge)
- **Pitch CV**: 1V/Oct pitch offset
- **Decay CV**: Decay time modulation (0-5V)
- **Tone CV**: Distortion modulation (0-5V)

### Outputs
- **Out**: Audio output (±5V)

### Indicators
- **Active LED**: Shows envelope level

## TR-808 Kick Drum Theory

### Original Circuit
The 808 kick uses a **Bridged-T oscillator** - a self-damping sine wave oscillator that:
- Doesn't require a separate envelope generator
- Self-oscillates when triggered
- Creates naturally decaying sine waves
- Produces characteristic sub-bass frequencies

### Key Sound Elements
1. **Sine wave body** - Pure, round tone
2. **Pitch envelope** - Higher pitch at attack, sweeps down
3. **Amplitude envelope** - Fast attack, exponential decay
4. **Slight pitch drift** - Adds organic character

### The Pitch Envelope
The defining characteristic of 808-style kicks:
- Initial pitch 2-4× higher than sustain pitch
- Fast decay (5-100ms) to base frequency
- Creates the percussive "punch" and "thump"
- Higher pitch sweep = more "zappy" attack
- Lower pitch sweep = mellow, droning kick

### Typical Frequencies
| Component | Range |
|-----------|-------|
| Attack pitch | 60-300 Hz |
| Sustain pitch | 30-80 Hz |
| 808 reference | 56 Hz (low A) |

## DSP Implementation

### Oscillator Phase Reset on Trigger

**Critical**: The oscillator phase MUST be reset to 0 on each trigger for consistent attack transients.

Without phase reset, the sine oscillator continues from wherever it was, causing:
- Random phase at attack = inconsistent high-frequency transients
- Some hits have bright "spike" in spectrogram, others don't
- Perceived volume inconsistency

From [Perfect Circuit - Kick Drum Synthesis](https://www.perfectcircuit.com/signal/kick-drum-synthesis):
> "When using a free-running oscillator, its phase is inconsistent. This can not only lead to annoying clicks and pops but can also lead to inconsistency in the perceived volume of the sub kick."
> "The solution is to sync the phase when the gate is high... Every time a gate-on is received, the oscillator's phase is reset to 0°."

```javascript
// On trigger - ALWAYS reset phase
if (trig >= 1 && lastTrig < 1) {
    phase = 0;  // Reset phase for consistent attack
    ampEnv = 1;
    pitchEnv = 1;
}
```

### Dual Envelope System
```javascript
// On trigger
phase = 0;       // Reset oscillator phase
ampEnv = 1;      // Start amplitude envelope at max
pitchEnv = 1;    // Start pitch envelope at max

// Decay rates (exponential)
const ampDecayMs = 20 + decayParam * 480;    // 20-500ms
const pitchDecayMs = 5 + totalDecay * 95;     // 5-100ms (faster)

ampDecayRate = Math.exp(-4.5 / ampDecaySamples);
pitchDecayRate = Math.exp(-4.5 / pitchDecaySamples);
```

### Frequency Calculation
```javascript
// Base frequency from knob (30-150Hz)
const baseFreq = 30 + pitchKnob * 120;

// Apply 1V/Oct from CV
const freqWithCV = baseFreq * Math.pow(2, pitchCV);

// Apply pitch envelope (sweeps from +2 octaves down to base)
const pitchSweepMult = 1 + pitchEnv * 2;  // 1x to 3x
const freq = freqWithCV * pitchSweepMult;
```

### Sine Oscillator
```javascript
// Phase accumulator
phase += (freq / sampleRate) * Math.PI * 2;
if (phase > Math.PI * 2) phase -= Math.PI * 2;

let sample = Math.sin(phase);
```

### Tone/Distortion
Soft clipping using tanh for warmth:
```javascript
if (toneAmount > 0) {
    const drive = 1 + toneAmount * 4;  // 1x to 5x
    sample = Math.tanh(sample * drive) / Math.tanh(drive);
}
```

### Final Output
```javascript
sample *= ampEnv;           // Apply amplitude envelope
out[i] = sample * 5;        // Scale to ±5V

// Decay envelopes
ampEnv *= ampDecayRate;
pitchEnv *= pitchDecayRate;
```

## Classic 808 Kick Parameters

### Sweet Spots
| Sound | Pitch | Decay | Tone |
|-------|-------|-------|------|
| Classic 808 | 0.2-0.3 | 0.5-0.7 | 0.0-0.2 |
| Trap sub | 0.1-0.2 | 0.7-1.0 | 0.0 |
| Punchy kick | 0.4-0.5 | 0.3-0.4 | 0.3-0.5 |
| Distorted | 0.3 | 0.5 | 0.7-1.0 |

## DSP References
- [Perfect Circuit: Kick Drum Synthesis](https://www.perfectcircuit.com/signal/kick-drum-synthesis) - Eurorack approach
- [N8 Synthesizers: DIY 808 Kick](https://www.n8synth.co.uk/diy-eurorack/eurorack-808-kick/) - Circuit analysis
- [MusicRadar: Analogue Kick Synthesis](https://www.musicradar.com/how-to/make-analogue-style-kick)
- [Roland TR-808 Wikipedia](https://en.wikipedia.org/wiki/Roland_TR-808) - Historical reference

## Hardware References
- [2hp Kick Product Page](https://www.twohp.com/modules/p/kick)
- [Baratatronix: 808 Tom Synthesis](https://www.baratatronix.com/blog/808-tom-synthesis) - Related circuit

## Potential Improvements
- Add click/transient generator
- Implement analog waveshaping options
- Add sub-oscillator for extended low-end
- Velocity sensitivity
- Multiple envelope modes (linear, exponential, logarithmic)

## Sources
- [2hp Kick](https://www.twohp.com/modules/p/kick)
- [ModularGrid - 2hp Kick](https://www.modulargrid.net/e/2hp-kick)
- [TR-808 Service Manual](https://www.synthxl.com/wp-content/uploads/2018/04/Roland-TR-808-Service-Manual.pdf)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/kick.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30, complete)

- Trigger detection remains sample-accurate at the app's 1V trigger threshold;
  phase resets on every accepted edge for repeatable attacks.
- Pitch, Tone, and their CV paths are evaluated per sample. Pitch CV keeps the
  documented 1V/octave relationship across a bounded +/-5V range, while the
  oscillator is capped below Nyquist so an invalid or extreme control cannot
  poison phase state.
- Non-finite controls and CV samples recover to their documented defaults or 0V.
  Output remains finite and within the +/-5V audio rails.
- Focused and module-contract validation passes trigger, Pitch/Decay/Tone/Click,
  CV, decay, rail, finite, full-buffer, LED, and reset assertions.
- The strict 44.1/48/96kHz by 128/512 matrix completes nine scenarios with
  finite output, zero voltage flags, stable buffers, and maximum Node
  diagnostic time below 0.161ms per block.

## Implementation Plan for 2026-11-28

**Punch and velocity.** Render an isolated 60 Hz kick, a repeated 152 BPM sixteenth-note figure and the KICK stem from *Fracture 168* r1. Compare the existing phase reset and one pitch envelope with a short 8–15 ms beater sweep over a slower body drop. Plot the first 25 ms and track pitch over the following 150 ms. Record where a retrigger interrupts a nonzero tail. Compare a short de-click on voice stealing with immediate retrigger while keeping the initial attack intact. The 808 bridged-T circuit supplies an attack/body reference. A dual exponential is our proposed approximation. [Werner et al., TR-808 bass drum circuit and measurements (2014)](https://pure.qub.ac.uk/en/publications/a-physically-informed-circuit-bendable-digital-model-of-the-rolan/)

Sample `vel` on the trigger edge, with 10 V unpatched and 0 V silent. At 2.5, 5 and 10 V compare body RMS and the attack-to-body energy ratio. Match the complete phrase once for listening. Test Tone at full drive for folded products and verify an omitted model/velocity cable recalls the existing hit. The choice between a brighter click and a longer body should be made with the bassline playing. [Drum comparison and public exposure](../topics/dsp-upgrade-review.md#drum-dynamics)

## DSP Audit (2026-11-28)

Beater retains the existing tuning and adds a 12 ms pitch transient, a slower body sweep, a 2 ms retrigger release and oversampled Tone. Model and 0–10 V velocity are sampled on the triggering frame. Four default hits per second at 48 kHz measured 0.355/0.711/1.422 V RMS at 2.5/5/10 V, with 1.193/2.394/4.847 V peaks. The attack-to-body ratio (first 5 ms versus 25–80 ms) rose from 5.55 to 6.81 dB. A prototype accumulated 14.6 mV at full velocity. The final 8 Hz blocker lowered the four-second mean to 0.045 mV.

Classic with no velocity cable matched every archived KICK stem for eight seconds at 48 kHz, 128 frames, seeded random source 124781, in the November 28 public snapshot. The comparison included every affected rack in the 34-patch catalogue. The four-second micro-test and public stems serve different purposes. The Fracture 168 r1 modeled kick needed +0.095 dB to match its eight-second Classic stem. The generator writes that pair and the two complete mixes with common headroom. Independent listening remains pending. [Reproduce the audition files](../experiments/drum-model-audition.mjs)

### Sidebar insertion, 28 November 2026

A freshly inserted KICK should play Beater on the first trigger. Use a host insertion setting of `model: 1`. Changing the DSP or patch default would reinterpret old v3 shares and compact Patch Script sources. Verify the sidebar switch, saved parameters, explicit Classic insertion, copying and reloading an old patch, and formatted script round trips. Audio processing and gate timing use the existing model selector.

The sidebar click regression verifies the rendered switch and live DSP mirror, and save, import, paste and Patch Script round trips retain the chosen model. See [drum insertion tests](../../tests/app/drum-insertion.test.js).
