# Snare Pro

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Snare+Pro)

1. Start playback. Track A plays the backbeats and ghost notes, and track B plays the higher rim strikes. Track C sends the velocity for every head and rim.
2. Lower Snappy to hear the head and its overtone. Lengthen Body, then restore Snappy and shorten Wire D so the pitched shell outlasts the wires.
3. Reverse those decay settings to leave a noise tail. Raise Tone and Drive to sharpen the accented strokes.

## In a composition

Send a main backbeat to Head and a second, syncopated gate to Rim. Route the same velocity lane to both articulations by programming a velocity step wherever either trigger fires. A rim can ring through the next head, and simultaneous hits excite both voices.

## Panel reference

### Controls

| Control | Operation |
| --- | --- |
| Tune (`tune`) | Sets shell tuning from 112 to 336 Hz and transposes the independent rim modes. |
| Body (`body`) | Sets shell weight and decay, from 85 to 680 ms to −60 dB. |
| Snappy (`snappy`) | Mixes wire noise and its brighter air component into the head. |
| Wire D (`wireDecay`) | Sets wire decay independently, from 75 ms to 1.05 s to −60 dB. |
| Tone (`tone`) | Tunes the wire band and stick brightness. |
| Drive (`drive`) | Adds saturation with compensated output gain. |

### Inputs

| Jack | Signal and operation |
| --- | --- |
| Head (`trig`) | A rising 1 V edge strikes the shell, stick and wires. |
| Rim (`rimTrig`) | A separate rising 1 V edge strikes the high-Q rim modes. |
| Vel (`vel`) | Samples 0–10 V separately on each head and rim edge. Unpatched is 10 V. |
| V/Oct (`tuneCV`) | Bipolar ±5 V pitch CV at one octave per volt. |
| Snap (`snappyCV`) | Bipolar ±5 V adds or subtracts a full Snappy range. |
| Wire D (`wireDecayCV`) | Bipolar ±5 V adds or subtracts the full wire decay range. |

### Outputs

| Jack | Signal and operation |
| --- | --- |
| Out (`out`) | Mono ±5 V sum of the shell, wires, stick and rim. The LED follows its level. |

## Design background

Two pitched shell modes sit below the filtered snare-wire noise. The rim has its own pair of ringing modes, letting it retain its pitch and decay during head retriggers. [Circuit references and measurements](../../research/modules/snare-pro.md)
