# Transient Gate

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Transient+Gate)

1. Open **Test - Transient Gate** and start audio. A VCO provides the continuous sound while a three-in-eight Euclidean rhythm opens the gate.
2. Set Punch to zero, then bring it up. Listen for the extra edge at the beginning of each burst. Hold and Release control how much sound follows that edge.
3. Turn Range towards 0 dB to hear the VCO between hits. Return it to −60 dB to leave space between them.

## In a composition

TRANSIENT GATE reduces material between hits and can add a short accent when a hit opens the gate. A separate key can turn a continuous sound into a rhythm.

Patch a noisy drum recording to In and leave Key empty. Raise Threshold just above the spill, then lengthen Hold until the gate stays open through the drum's body. For keyed bass, plug the kick trigger into Key and a bass tone into In. Gate Out can fire an envelope during the same opening.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Threshold (`threshold`) | Sets the opening level from −60 to 0 dB relative to 5 V peak. |
| Hold (`hold`) | Holds the gate open for 1–120 ms after the detector drops below the closing point. |
| Release (`release`) | Sets the 10–500 ms fade towards the closed level. |
| Punch (`punch`) | Boosts the leading edge. The accent window spans 2 ms near minimum and 15 ms at maximum. A steady detector produces less accent than a sudden hit. |
| Range (`range`) | Sets closed attenuation from −60 dB to 0 dB. The green LED lights while the gate is open. |

### Inputs

| Jack | Signal | What it does |
| --- | --- | --- |
| In (`in`) | Audio | Mono audio to gate. With Key unpatched this also drives the detector. |
| Key (`key`) | Audio, trigger or gate | An external signal opens the gate. A patched silent key keeps the gate closed. |

### Outputs

| Jack | Signal | What it does |
| --- | --- | --- |
| Out (`out`) | Audio | Sends the gated and accented sound at up to ±5 V. The output rejects sustained DC. Quiet signals keep their treble when the gate is open. |
| Gate (`gateOut`) | Gate | Outputs 10 V while open and through Hold, then 0 V when Release starts. |

The logic gate rises on the triggering sample. The audio arrives 42 samples later at 44.1/48 kHz (0.875 ms at 48 kHz), or 36 samples later at 96 kHz (0.375 ms). Allow for that delay if you also mix a separate dry copy. Punch reserves headroom for high-level transients while leaving quiet signals in the linear part of the soft knee.

## Design background

Klark Teknik's DN530 combines a noise gate with an opening accent. This rack version uses a shorter punch window, a soft peak limit and a dedicated logic output. [Research and implementation notes](../../research/modules/tgate.md)
