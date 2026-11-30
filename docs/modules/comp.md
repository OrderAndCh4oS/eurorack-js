# Stereo compressor and limiter

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+COMP)

1. Start the patch. A triangle and a saw reach the stereo inputs, while a clocked kick feeds Sidechain. The scope shows the detector envelope and gain reduction. Listen to the stereo tones dip around each kick.
2. Lower Threshold to deepen the dip, then extend Release and hear how long the tones take to recover. Use Byp to compare levels with the processing switched out.

## In a composition

For a dance bass, let the kick drive the detector and time the recovery to the offbeat. For gentle bus compression, leave Sidechain empty and let the stereo material drive its own gain changes.

## Panel reference

### Controls

| Panel | What it does |
| --- | --- |
| Thrs (`threshold`) | Sets the level above which gain reduction begins. |
| Ratio (`ratio`) | Sets how strongly levels above the threshold are reduced in compressor mode. |
| Atk (`attack`) | Sets how quickly gain reduction develops after the level rises. |
| Rel (`release`) | Sets how quickly gain returns as the detector level falls. |
| Make (`makeup`) | Raises the processed level to compensate for the level lost to compression. |
| Det dB (`detectorTrim`) | Scales the internal or patched detector by −18 to +18 dB. At 0 dB the original kick drives the detector at unity. |
| SCF (`sideFilter`) | Sets the cutoff of the detector filter. The filter affects what drives compression. |
| Mix (`mix`) | Blends uncompressed and compressed sound for parallel compression. |
| Color (`color`) | Follow recalls the original sound of each mode. Clean uses the direct VCA. DBX introduces broadband odd harmonics and softens the compressor knee. Vari-Mu rounds low mids. Both explicit colors remove output bias and align dry and processed signals. |
| Mode (`mode`) | Comp applies a soft knee. Limit catches peaks. Vari-Mu increases the effective ratio gradually with level and adds 2× oversampled low/mid valve color. Its dry and wet paths both delay by 24 samples (0.5 ms at 48 kHz). |
| Det (`detector`) | Chooses a slower average-energy (RMS) reading or a peak-sensitive reading. |
| Filt (`filterMode`) | Turns the detector filter off or selects high-pass or low-pass operation. |
| Byp (`bypass`) | Switches the processing out for comparison with the original signal. |

### Inputs

| Jack | Signal | What it does |
| --- | --- | --- |
| L (`inL`), R (`inR`) | Audio · ±10 V | Accepts stereo mixer peaks. Both sides share gain reduction to preserve their balance. |
| SC (`sidechain`) | Audio · ±10 V | Supplies a separate sound to drive the detector, such as a kick ducking a pad. |
| Thr (`thresholdCV`) | Control voltage | Changes the level at which compression starts. |
| Atk (`attackCV`) | Control voltage | Changes how fast the compressor reacts to an onset. |
| Rel (`releaseCV`) | Control voltage | Changes how fast the gain recovers. |
| Mak (`makeupCV`) | Control voltage | Changes the post-compression gain. |
| Flt (`filterCV`) | Control voltage | Moves the cutoff of the detector filter. |

### Outputs

| Jack | Signal | What it does |
| --- | --- | --- |
| L (`outL`), R (`outR`) | Audio · ±5 V | Carries the corresponding side of the stereo mix. Output peaks above 4.5 V in magnitude round off smoothly, including in bypass. |
| Env (`env`) | Control voltage · 0 to 10 V | Reports the level sensed by the detector as a control voltage. |
| GR (`gr`) | Control voltage · 0 to 10 V | Reports the amount of gain reduction for a scope or another CV destination. |

## Design background

This is a stereo-linked feed-forward dynamics processor. The detector measures level, then applies one gain change to both channels to keep the stereo image stable.

[Research and implementation notes](../../research/modules/comp.md)
