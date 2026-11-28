# Snare Drum Synthesizer (snare)

## Implementation Plan for the November 2026 correction

The `snare` voice uses a deterministic 32-bit noise generator for its wire sound. Wrap each multiply and addition to an unsigned word, following the FOLD PERC implementation. Retain the previous low-pass estimate when subtracting the noise floor and scale its pole from the 44.1 kHz design rate. Repeated strikes should still have an audible noise band after minutes of playback, with a near-zero mean. Existing Snap, Decay, Pitch, trigger, CV, LED and audio connections carry over. [ECMAScript `Math.imul`](https://tc39.es/ecma262/#sec-math.imul)

Run the focused drum tests, strict voltage matrix and full unit suite on `main`. Fourteen public patches use SNARE and provide mix-level comparisons.

## Hardware Reference
- **Based on**: [2hp Snare](https://www.twohp.com/modules/p/snare)
- **Classic Reference**: Analog snare drums (TR-808, TR-909)
- **ModularGrid**: [2hp Snare](https://www.modulargrid.net/e/2hp-snare)

## Specifications

### Features
- Triangle oscillator body + filtered noise
- Independent body and noise envelopes
- Snap control for snare wire intensity
- 1V/Oct pitch tracking
- CV modulation over all parameters

### Controls
- **Snap**: Noise/attack intensity (0-1), controls snare wire amount
- **Decay**: Overall envelope length (30-300ms body, 10-150ms noise)
- **Pitch**: Body oscillator frequency (100Hz - 400Hz)

### Inputs
- **Trigger**: Starts drum sound (≥1V rising edge)
- **Pitch CV**: 1V/Oct pitch offset
- **Decay CV**: Decay time modulation (0-5V)
- **Snap CV**: Snare intensity modulation (0-5V)

### Outputs
- **Out**: Audio output (±5V)

### Indicators
- **Active LED**: Shows envelope level

## Snare Drum Synthesis Theory

### Acoustic Snare Anatomy
A real snare drum produces sound from two sources:
1. **Drum head vibration** - Tonal component (~150-400Hz)
2. **Snare wires** - Noisy rattling against bottom head

### Synthesis Architecture
```
             ┌──────────┐
Trigger ────►│ Body Env │──►┌─────────┐
             └──────────┘   │         │
                            │  Mixer  ├───► Output
             ┌───────────┐  │         │
Trigger ────►│ Noise Env │──►└─────────┘
             └───────────┘
                  │
             ┌────▼────┐
             │ HP Filt │
             └────┬────┘
                  │
             ┌────▼────┐
             │  Noise  │
             └─────────┘
```

### Body Oscillator
- **Triangle wave** preferred over sine for slight harmonic content
- Frequency range: 100-400Hz (typically ~200Hz)
- Fast attack, medium decay envelope

### Snare Wires (Noise)
- **White noise** filtered through highpass
- Faster decay than body (creates "crack" before "thump")
- HPF removes low frequencies, emphasizes high-frequency rattle
- Mix ratio controlled by Snap parameter

## DSP Implementation

### Oscillator Phase Reset on Trigger

**Critical**: The body oscillator phase MUST be reset to 0 on each trigger for consistent attack.

The snare body uses a triangle oscillator. Without phase reset:
- Random starting phase = inconsistent body tone on attack
- Some hits start at peak, others at zero-crossing
- Affects perceived punch and consistency

This follows the same principle as kick drums - single-oscillator tonal percussion needs phase sync.

```javascript
// On trigger - ALWAYS reset phase
if (trig >= 1 && lastTrig < 1) {
    phase = 0;   // Reset phase for consistent attack
    ampEnv = 1;
    noiseEnv = 1;
}
```

### Dual Envelope System
```javascript
// On trigger
phase = 0;      // Reset oscillator phase
ampEnv = 1;     // Body envelope
noiseEnv = 1;   // Noise envelope (faster decay)

// Body decay: 30-300ms
const ampDecayMs = 30 + decayParam * 270;
ampDecayRate = Math.exp(-4.5 / ampDecaySamples);

// Noise decay: 10-150ms (faster for snap/crack)
const noiseDecayMs = 10 + decayParam * 140;
noiseDecayRate = Math.exp(-4.5 / noiseDecaySamples);
```

### Triangle Oscillator
```javascript
// Frequency from knob + CV (100-400Hz, 1V/Oct)
const baseFreq = 100 + pitchParam * 300;
const freq = baseFreq * Math.pow(2, pitchCV);

// Phase accumulator
phase += freq / sampleRate;
if (phase > 1) phase -= 1;

// Triangle wave
const triSample = 4 * Math.abs(phase - 0.5) - 1;
```

### Noise Generation with Highpass
```javascript
// Linear congruential generator for white noise
noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
const noise = ((noiseState >>> 16) / 32768 - 1);

// Simple highpass filter (removes low end for snare character)
const filteredNoise = noise - noiseFilterState;
noiseFilterState += filteredNoise * (1 - 0.85 ** (44100 / sampleRate));
```

### Mixing Body and Noise
```javascript
// Body with envelope (reduced by snap)
const body = triSample * ampEnv * (1 - snapAmount * 0.5);

// Noise with faster envelope and snap amount
const snareNoise = filteredNoise * noiseEnv * snapAmount;

// Final mix with soft clipping
let sample = body + snareNoise * 1.5;
sample = Math.tanh(sample * 1.2);
out[i] = sample * 5;
```

## Classic Snare Parameters

### Sweet Spots
| Sound | Snap | Decay | Pitch |
|-------|------|-------|-------|
| 808 Snare | 0.3 | 0.4 | 0.3 |
| 909 Snare | 0.5 | 0.5 | 0.5 |
| Tight crack | 0.8 | 0.2 | 0.6 |
| Loose thump | 0.2 | 0.7 | 0.3 |
| Rimshot | 0.9 | 0.1 | 0.8 |

### Envelope Recommendations
- **Attack**: Near-instantaneous (0ms)
- **Sustain**: None (percussive sounds don't sustain)
- **Body decay**: 200-300ms for authentic character
- **Noise decay**: 50-150ms (shorter = snappier)

## DSP References
- [Sound On Sound: Practical Snare Synthesis](https://www.soundonsound.com/techniques/practical-snare-drum-synthesis)
- [Sound On Sound: Synthesizing the Snare](https://www.soundonsound.com/techniques/synthesizing-drums-snare-drum)
- [McGill Percussion Synthesis](https://cim.mcgill.ca/~clark/nordmodularbook/nm_percussion.html)
- [CCRMA Percussion](https://ccrma.stanford.edu/~sdill/220A-project/drums.html)

## Hardware References
- [2hp Snare Product Page](https://www.twohp.com/modules/p/snare)
- [Corsynth DR-02 Snare](https://corsynth.com/home/modules/dr02)

## Potential Improvements
- Add resonant body mode (tuned bandpass)
- Multiple noise color options (white, pink, filtered)
- Implement ring modulation for metallic overtones
- Add velocity control over snap/decay
- Separate outputs for body and noise

## Sources
- [2hp Snare](https://www.twohp.com/modules/p/snare)
- [ModularGrid - 2hp Snare](https://www.modulargrid.net/e/2hp-snare)
- [TR-808 Service Manual](https://www.synthxl.com/wp-content/uploads/2018/04/Roland-TR-808-Service-Manual.pdf)

## DSP Audit (2026-07-11)

- **Runtime matrix**: deterministic stimulus completed at 44.1, 48, and 96 kHz with 128- and 512-sample blocks; outputs were finite and input/output buffer identities remained stable.
- **Matrix sweep**: No voltage-contract violation was observed across the full matrix control sweep.
- **Coverage**: Focused DSP coverage exists in `tests/dsp/snare.test.js`; the audit harness supplements rather than replaces its behavioral assertions.
- **Interpretation**: this baseline detects runtime, range, reset, and broad spectral regressions. It does not establish hardware fidelity or replace listening tests and module-specific assertions.
- **Next action**: follow the priority and acceptance criteria in [the central sound engineering audit](../sound-engineering-review.md).

## Individual Contract Audit (2026-07-30, complete)

- Trigger edges reset the body phase and both envelopes for repeatable attacks.
  Pitch and Snap CV remain per-sample; Decay CV is intentionally sampled at the
  trigger that establishes the voice envelope.
- Pitch CV preserves 1V/octave over a bounded +/-5V range and the body oscillator
  stays below Nyquist. Non-finite controls and CV recover without contaminating
  oscillator, envelope, filter, LED, or output state.
- Reset now restores the seeded noise generator as well as the body/filter
  state, making identical post-reset hits deterministic.
- Output remains within the +/-5V audio rails through the existing soft
  saturation. Focused and module-contract validation passes 36 module
  assertions spanning every control/CV, noise/body behavior, rails, finite
  recovery, LED behavior, buffers, and reset.
- The strict 44.1/48/96kHz by 128/512 matrix completes seven scenarios with
  finite output, zero voltage flags, stable buffers, and maximum Node
  diagnostic time below 0.184ms per block.

## Implementation Plan for 2026-11-28

**Shell, stick and wires.** Compare the repaired triangle/noise voice with two decaying shell modes, a 1–3 ms stick and band-shaped wire noise. Start near 180–260 Hz and audition a second mode near 1.55×. Record the actual pitch ratio chosen. The service notes describe separate tonal and noise paths. The proposed frequencies and air shelf are tunable voicing decisions. Save shell-only, wire-only and combined hits, with a fixed noise sequence for paired comparisons and several seeds for repeatability. [Roland TR-808 service notes, snare circuit (1981)](https://www.synfo.nl/servicemanuals/Roland/ROLAND_TR-808_SERVICE_NOTES.pdf#page=6)

Use the ghost-to-backbeat run in *Fracture 168* r1. Inspect the first 3 ms, shell decay from 5–80 ms and wire energy around 1.8–5 kHz later in the hit. Sample 0/2.5/5/10 V velocity at the trigger and confirm a change mid-tail has no effect on that strike. Listen for a quiet wire that still reads against the hats and a full hit that retains a pitched body. Check long signed mean over complete repeated hits, PRNG recovery and saturation aliases. Keep a full unpatched hit in the legacy model as the compatibility reference. [Prior repair and public comparisons](../topics/dsp-upgrade-review.md#drum-dynamics)

## DSP Audit (2026-11-28)

Shell uses modes at 1× and 1.55× the body tuning, a 2.5 ms sinusoidal stick and filtered wire noise with separate high air. The tone/noise sum enters a 2× oversampled shaper. A full-hit prototype showed 8.7 mV DC across repeated hits. With the 8 Hz blocker, default four-hit-per-second output averaged under 0.001 mV in four seconds at 48 kHz. Peaks were 1.041/2.182/4.737 V at 2.5/5/10 V. RMS was 0.156/0.316/0.662 V. The first 5 ms relative to 25–80 ms rose from 9.35 to 10.05 dB. A model switch during a tail takes effect on the next strike.

Every Classic SNARE stem in the November 28 public snapshot matched the previous implementation exactly for eight seconds at 48 kHz and 128 frames. The full-strength and seeded-noise compatibility checks include Fracture 168 r1, whose Shell render needed +1.56 dB for an RMS-matched stem. Across the full mix, changing all three drum models needed +0.14 dB. Human preference remains pending. [Reproduce the audition files](../experiments/drum-model-audition.mjs)

### Sidebar insertion, 28 November 2026

A freshly inserted SNARE should play Shell on the first trigger. Use a host insertion setting of `model: 1`. Changing the DSP or patch default would reinterpret old v3 shares and compact Patch Script sources. Verify the sidebar switch, saved parameters, explicit Classic insertion, copying and reloading an old patch, and formatted script round trips. Audio processing and gate timing use the existing model selector.

The sidebar click regression verifies the rendered switch and live DSP mirror, and save, import, paste and Patch Script round trips retain the chosen model. See [drum insertion tests](../../tests/app/drum-insertion.test.js).
