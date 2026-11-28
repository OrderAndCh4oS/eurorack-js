# Stereo Analog Filter

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+Stereo+Analog+Filter)

1. Press **Start** to hear the eight-step bass line. Its repeating envelope opens Diode on every gate. Reduce CV Amt until the sweep fits the bass register.
2. Raise Res, switch to Ladder and vary Drive. At high resonance the stages compress a hard strike. Lower Drive to hear the resonance ring.
3. Select SEM. Sweep SEM Resp from the bottom through the notch to high-pass at three-quarters travel. At the top you hear band-pass.

## In a composition

Patch the two outputs of a stereo oscillator to L and R. With SEM selected, turn SEM Resp to its LP end, hold a fifth and sweep Cutoff. For a mono bass patch, connect only L and route both outputs to OUT. Both channels follow the same CV and keep independent filter state.

## Panel reference

### Controls

| Control | What it does |
| --- | --- |
| Cutoff (`cutoff`) | Sweeps 20 Hz to 20 kHz exponentially, limited to 45% of the host sample rate. |
| Res (`resonance`) | Raises feedback in the ladders and narrows the SEM resonance. |
| Drive (`drive`) | Increases the signal driving the filter from 1× to 5×. |
| CV Amt (`cvAmt`) | Sets cutoff modulation from inverted to positive. Full positive tracks 1 V/oct. |
| Mode (`mode`) | Selects Diode, Ladder or SEM. A 4 ms fade clears the old topology's tail. |
| SEM Resp (`response`) | Blends LP, notch at 0.375, HP at 0.75 and BP at 1 in SEM mode. Both ladders are low-pass. |

### Inputs

| Jack | Signal and operation |
| --- | --- |
| L, R (`inL`, `inR`) | Independent ±5 V audio. L feeds an unpatched R. |
| Cut (`cutoffCV`) | Bipolar ±5 V pitch CV for the cutoff. CV Amt sets the tracking depth. |
| Res, Drive (`resCV`, `driveCV`) | ±5 V adds or subtracts a full knob range. Each CV defaults to 0 V. |

### Outputs

| Jack | Signal and operation |
| --- | --- |
| L, R (`outL`, `outR`) | Filtered ±5 V stereo audio. The LED follows the louder channel. |

## Design background

Diode uses unequal poles and asymmetric saturation for an acid bass sweep. Ladder uses four matched nonlinear stages. SEM uses a two-integrator state-variable response inspired by the original Oberheim filter. [Research and implementation notes](../../research/modules/analog-vcf.md)
