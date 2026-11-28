# Stereo saturation

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Stereo+Saturation)

1. Start the demo. The kick, snare and hat share a mixer feeding the left input. Both SAT outputs carry the centered drum bus.
2. Turn Mix down to hear the original transients, then bring it back up. Listen for the quiet snare pickups around the second backbeat. Switch from Tube to Tape for a softer hat. Try Overdrive for a leaner kick underneath the snare.

## In a composition

For a wide brass take, patch both channels and increase Bias on the loudest phrase. Return Mix toward the center to recover some of the original attack.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Drive (`drive`) | Raises saturation with fixed gain compensation calibrated for a 2 V peak sine. |
| Bias (`bias`) | Offsets the clipping operating point. Either direction introduces even harmonics. |
| Tone (`tone`) | Tilts the spectrum around 1 kHz. Turn right for brighter treble and less bass. |
| Mix (`mix`) | Blends delayed dry and wet in linear proportions. Both paths have 36 samples of latency, including at fully dry. |
| Out dB (`output`) | Trims the final stereo mix from −12 to +6 dB. A peak LED meters the louder output. |
| Mode (`mode`) | Tube gives a soft asymmetric transfer under bias. Tape adds magnetic lag and high-frequency loss. OD cuts bass before clipping. |

### Inputs

| Jack | Signal | What it does |
| --- | --- | --- |
| In L (`inL`) | Audio · ±5 V | Left input. Also feeds the right channel while In R is unpatched. |
| In R (`inR`) | Audio · ±5 V | Independent right input for a stereo source. |

### Outputs

| Jack | Signal | What it does |
| --- | --- | --- |
| Out L (`outL`), Out R (`outR`) | Audio · ±5 V | Stereo output after parallel mixing and trim. |

## Design background

The three modes share a four-times oversampled saturation stage. Independent filter histories preserve stereo separation, and the wet paths reject the offset produced when one polarity distorts more than the other. [Research and implementation notes](../../research/modules/sat.md)
