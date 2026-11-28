# Stereo drone voice

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Drone+Voice)

1. Start the demo. The center of the low D stays in tune while an LFO brings different companion oscillators forward. Increase Spread to hear the beats speed up.
2. Choose Metal, raise Feed and patch a slow envelope into VCA. Listen for resonances that continue after the envelope closes. Move Form while they ring.

## In a composition

For a rising bed under a sparse melody, hold Root still and sweep Scan through one long phrase. For pitched percussion, turn Source down, patch a short external sound into In L and In R, select Metal and tune the resonator with V/Oct. Level fades the complete stereo return.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Root (`root`) | Tunes the center from 16.35 to 523.2 Hz before pitch CV. |
| Spread (`spread`) | Detunes the companions around their pitch centers. |
| Morph (`morph`) | Opens upper intervals from unison toward harmonic partials. |
| Scan (`scan`) | Brings different companions forward at their current pitches. |
| Seed (`seed`) | Recalls one of 32 arrangements of detuning and stereo delay taps. |
| Tone (`tone`) | Opens the low-pass filter on the source and the delay feedback path. |
| Time (`time`) | Lengthens echoes in Swarm and scales comb periods in Metal. |
| Form (`form`) | Spreads the delay taps and increases diffusion. |
| Feed (`feedback`) | Negative values invert each return. Positive values reinforce it. The center produces a single pass. |
| Source (`source`) | Sets the internal oscillator level. Set to zero for external processing. |
| Mix (`mix`) | Blends the direct signal and the stereo space. |
| Level (`level`) | Sets the final output level, including the ringing tail. |
| Engine (`engine`) | Swarm adds spaced repeats. Metal tunes eight short feedback delays around the played pitch. |

### Inputs

| Jack | Signal | What it does |
| --- | --- | --- |
| V/Oct (`vOct`) | CV · ±8 V | Transposes the drone and tuned combs by one octave per volt. |
| Spread (`spreadCv`), Morph (`morphCv`), Scan (`scanCv`), Form (`formCv`) | CV · ±5 V | Adds up to one full control span in either direction. |
| VCA (`levelCv`) | CV · 0–5 V | Controls the signal entering the space. Unpatched is fully open. |
| In L (`inL`), In R (`inR`) | Audio · ±5 V | Adds separate external channels before Tone and the VCA. Patch a mono source to both for a stereo return. |

### Outputs

| Jack | Signal | What it does |
| --- | --- | --- |
| Out L (`outL`), Out R (`outR`) | Audio · ±5 V | Carries the stereo voice. The two LEDs show output peaks. |

## Design background

The generator-level scan and spreadable comb resonances draw on the Down/Centre and Up/Up algorithms in Forge TME's Vhikk X firmware 006. This voice has its own oscillator tunings, diffusion network and control map. [Forge TME algorithm reference](https://forge-tme.com/vhikk-x/algos_06.html)

[Research and implementation notes](../../research/modules/drone-voice.md)
