# WARM

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Stereo+Warming+Unit)

1. Start the drum pattern. The snare and hat sit at different levels on the left and right. The kick also goes straight to Key so it can duck both channels together.
2. Switch Color from Boost to Tube, then Fuzz. Turn Mix toward dry until the stick comes back through the colored snare tail. The GR light shows how much the kick compresses the wet signal.

## In a composition

For a half-time groove, try 80 Hz Lo Cut on the wet path and start with Mix halfway up. The clean path keeps the kick fundamental while the distorted mids sustain between hits. The dry and wet paths align after 36 samples, or 0.75 ms at 48 kHz.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Drive (`drive`) | Pushes the selected circuit. Compensation is calibrated with a 2 V peak sine. |
| Color (`distType`) | Boost rounds the peaks. Tube adds even harmonics. Fuzz flattens both halves of the waveform. Square gives strong notes a rectangular shape. |
| Comp (`comp`) | Increases the ratio, lowers the threshold and adds makeup. The linked RMS detector applies the same gain to both sides. |
| Lo Cut (`loCut`) | Selects Off, 40, 80, 150 or 300 Hz before the internal compressor and drive. |
| Hi Cut (`hiCut`) | Opens the 12 dB/octave post-drive low-pass from 70 Hz to 20 kHz. |
| Gate (`gate`) | Suppresses quiet tails on the wet bus. Zero disables gating. |
| Mix (`mix`) | Blends the aligned dry and processed signals. |
| Level (`outLvl`) | Trims the final output. Zero mutes, 80% is unity, and full clockwise adds about 1.94 dB. |

### Inputs

| Jack | What it does |
| --- | --- |
| L (`inL`) | Feeds the left channel and normals to R when its jack is empty. |
| R (`inR`) | Feeds a separate right channel, including silent passages. |
| Key (`sidechain`) | Replaces the internal compressor detector input. A silent key allows the gain to recover. |
| Drive (`driveCV`), Hi Cut (`hiCutCV`), Mix (`mixCV`) | ±5 V moves each associated knob by up to its full range. |

### Outputs

| Jack | What it does |
| --- | --- |
| L (`outL`), R (`outR`) | Deliver the processed stereo mix within the ±5 V audio rails. |

## Design background

OTO BOUM's stereo warming workflow informed the panel. Our four original transfer curves run at 4×, with the EQ, compressor and gate at the rack rate. [Design and measurements](../../research/modules/warm.md)
