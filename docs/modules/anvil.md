# Anvil

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Anvil)

1. Open **Test - Anvil** and start audio. GATE SEQ track A plays eight steps, with a quiet double strike before the last hit.
2. Turn Harm down, then up, while the rhythm plays. Listen to the spacing of the tones above the lowest note. Raise Fold to put a brighter edge on the louder hits.
3. In GATE SEQ, select Velocity and raise a quiet step to 10 V. The strike gets louder and brings out more of the metal and mallet noise.
4. Select Skin and shorten Decay. Switch to Liquid for a short pitched dive at the same tuning.

## In a composition

ANVIL plays one struck body at a time. Skin gives a tuned drum, Liquid sweeps down into its note, and Metal rings at several inharmonic pitches.

Tune Skin to a bass line using V/Oct and keep Fold low for a clear fundamental. Let the strongest steps play at full velocity and use 3–5 V for quieter answers. For a longer clang, switch to Metal and open Decay between sparse triggers. A new trigger takes over the ringing voice.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Pitch (`pitch`) | Tunes the body from C1 to C6 before pitch CV. |
| Morph (`morph`) | Moves through sine, triangle, saw and square. High modes soften near the top of the audio range. |
| Harm (`harm`) | Changes the upper modes' spacing and contribution. |
| Fold (`fold`) | Folds the combined sound into brighter harmonics. |
| Attack (`attack`) | Moves from a sharp mallet to a softer onset, about 0.5–50 ms. |
| Decay (`decay`) | Sets the fundamental's fall by 60 dB, approximately 45 ms to 1.55 s. |
| Noise (`noise`) | Adds a short burst to the strike. Higher velocities make it brighter. |
| Mode (`mode`) | Selects Skin, Liquid or Metal for the next strike. The green LED follows activity. |

### Inputs

| Jack | Signal | What it does |
| --- | --- | --- |
| Trig (`trig`) | Trigger | Strikes on a rising edge at 1 V and resets all six oscillator phases. |
| Vel (`vel`) | CV | Reads 0–10 V at the trigger. Higher levels increase loudness and brightness. The unpatched input plays at full strength. |
| V/Oct (`vOct`) | Pitch CV | Changes the pitch continuously at 1 V per octave, with up to ±5 V of input. |
| Morph (`morphCV`) | CV | Adds to Morph. ±5 V spans one full control range in either direction. |
| Harm (`harmCV`) | CV | Moves the upper modes' tuning and level. |
| Fold (`foldCV`) | CV | Changes the amount of folding during a strike. |
| Decay (`decayCV`) | CV | Shortens or lengthens the ringing body. |

### Outputs

| Jack | Signal | What it does |
| --- | --- | --- |
| Out (`out`) | Audio | Sends the mono struck voice to a mixer, effect or OUT, up to ±5 V. |

## Design background

The voice draws on Basimilus-style percussion and the mallet and material controls of modal instruments. Its six oscillators, velocity response and mode tunings are original to the rack. [Research and implementation notes](../../research/modules/anvil.md)
