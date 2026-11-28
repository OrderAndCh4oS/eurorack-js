# BD9

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+BD9)

1. Start playback. The quarter-note kicks include a softer pickup on step 15. GATE SEQ sends the note and its velocity together.
2. Lower Click, then raise Sweep. Sweep D lengthens the pitch fall while Decay sets how long the bass note remains.
3. Increase Scoop to clear the 350 Hz region. Raise Drive to bring out harmonics on the harder kicks.

## In a composition

Patch the bass sequencer's pitch CV to V/Oct for a tuned kick. Use a short Decay for a busy bass line and raise only Sweep D when the beater needs to cut through. A separate velocity lane can accent the downbeat without extending the sub-bass tail.

## Panel reference

### Controls

| Control | Operation |
| --- | --- |
| Pitch (`pitch`) | Tunes the settled note from 25 to 120 Hz. |
| Decay (`decay`) | Sets body decay from 100 ms to 2.2 s to −60 dB. |
| Sweep (`sweepAmt`) | Sets the depth of the two-stage pitch fall. |
| Sweep D (`sweepDecay`) | Sets the timing of the pitch fall. The fast stage runs from 5 to 40 ms. |
| Click (`click`) | Adds a short impulse and filtered beater noise. |
| Scoop (`scoop`) | Cuts up to 9 dB at 350 Hz before Drive. |
| Drive (`drive`) | Compresses peaks and adds harmonics with output gain compensation. |

### Inputs

| Jack | Signal and operation |
| --- | --- |
| Trig (`trig`) | A rising edge at 1 V strikes the kick and restarts its phase. |
| Vel (`vel`) | Samples 0–10 V on the trigger edge. The unplugged normal is 10 V. |
| V/Oct (`vOct`) | Bipolar ±5 V pitch CV, one octave per volt. |
| Dcy (`decayCV`) | Bipolar ±5 V adds or subtracts the full decay control range. |
| Drv (`driveCV`) | Bipolar ±5 V adds or subtracts the full drive control range. |

### Outputs

| Jack | Signal and operation |
| --- | --- |
| Out (`out`) | Mono ±5 V audio. The LED follows output level. |

## Design background

The two-stage pitch fall, separate beater and saturated sine/triangle body draw on the 909 family. The 350 Hz scoop gives low mids a dedicated control. [Circuit references and measurements](../../research/modules/bd9.md)
