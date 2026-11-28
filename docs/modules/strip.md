# STRIP

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Console+Strip)

1. Play the plucked-string sequence and return Mid dB to zero. Move it back toward −6 dB to hear the boxy resonance around 350 Hz fall away.
2. Set Gain near 45% to hear the clean preamp. Push it up until the attack rounds off, then compare the note tail at the same listening level.

## In a composition

Use one strip before a parallel drum send. Roll off energy below the drum's fundamental with HP Hz. A modest cut at 350 Hz can make space for a sustained bass without taking the stick out of a snare.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Gain (`gain`) | Moves from −12 dB up to clean unity at 45%, then drives the compensated preamp. |
| HP Hz (`hpf`) | Sets the 12 dB/octave high-pass between 20 and 300 Hz. |
| Low dB (`low`) | Boosts or cuts up to 12 dB with a shelf centered at 80 Hz. |
| Mid F (`midFreq`) | Sweeps the bell logarithmically from 150 Hz to 4 kHz. Its default is 350 Hz. |
| Mid dB (`midGain`) | Boosts or cuts the midrange by up to 12 dB. Deeper cuts and larger boosts narrow the band. |
| Hi dB (`high`) | Boosts or cuts up to 12 dB with a shelf centered at 8 kHz. |

### Inputs

| Jack | What it does |
| --- | --- |
| In (`in`) | Accepts mono audio. |
| Gain (`gainCV`) | ±5 V adds or subtracts the full travel of the Gain knob. |
| Mid F (`midFreqCV`) | Each volt doubles the mid frequency, up to the sweep limits. |

### Outputs

| Jack | What it does |
| --- | --- |
| Out (`out`) | Delivers the equalized mono signal within ±5 V. The peak light tracks the output. |

## Design background

The compensated console-style preamp runs at 2× and adds 24 samples, or 0.5 ms at 48 kHz. The high-pass, shelves, proportional-Q mid bell and 10 Hz DC blocker follow at the rack's sample rate. [Design and measurements](../../research/modules/strip.md)
