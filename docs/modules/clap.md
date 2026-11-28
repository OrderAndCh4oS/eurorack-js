# Clap

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Clap)

1. Start playback. Listen to the accented backbeats and quieter pickups in Wide/Slap. Use both outputs for stereo or L for mono.
2. Set Spread near maximum and shorten Decay to hear individual hand strikes. Select 909 Tight, then 808 Snappy, with the same pattern.
3. Raise Res and sweep Tone. Add Drive for a denser center while the quieter pickups keep their softer attack.

## In a composition

Layer a narrow 909 Tight clap over the snare on beats two and four. For a chorus, select Wide/Slap and let the stereo tail extend beyond the snare. Turning up Spread makes the individual strikes audible on a sparse backbeat.

## Panel reference

### Controls

| Control | Operation |
| --- | --- |
| Tone (`tone`) | Tunes the filtered noise around 800–2,500 Hz before mode and accent offsets. |
| Spread (`spread`) | Sets 5–28 ms between short strikes, captured at the start of a clap. |
| Decay (`decay`) | Sets the noise tail length after the last short strike. |
| Res (`res`) | Narrows the noise band around Tone. |
| Drive (`drive`) | Saturates the assembled clap with compensated output gain. |
| Mode (`mode`) | 909 Tight uses three short strikes, 808 Snappy uses three broader strikes, and Wide/Slap adds a fourth and a stereo tail. The next trigger selects the new mode. |

### Inputs

| Jack | Signal and operation |
| --- | --- |
| Trig (`trig`) | A rising edge at 1 V starts a new group of strikes. |
| Vel (`vel`) | Samples 0–10 V on the trigger edge to set level and brightness. Unpatched is 10 V. |
| Tone (`toneCV`) | ±5 V adds or subtracts a full control range. Unpatched is 0 V. |
| Dcy (`decayCV`) | ±5 V controls tail length across the knob range. Unpatched is 0 V. |

### Outputs

| Jack | Signal and operation |
| --- | --- |
| L (`outL`) | Left ±5 V audio. Use alone for a mono patch. |
| R (`outR`) | Right ±5 V audio. Wide/Slap adds a decorrelated side component to a common center. The LED follows the louder channel. |

## Design background

Filtered noise and a train of short bursts follow the documented 808 clap circuit. A separate noise envelope makes the diffuse tail, with an independent side component in Wide/Slap. [Circuit references and measurements](../../research/modules/clap.md)
