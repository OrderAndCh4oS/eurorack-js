# KAPUTT

## Try the patch

[Open in rack](https://eurorackjs.orderandchaos.xyz/?test=Test+-+KAPUTT)

1. Open **Test - KAPUTT** and start audio. A 120 BPM break from the top GATE SEQ runs through KAPUTT. The lower GATE SEQ holds pads at the ends of bars: Stutter, Reverse, Scramble and Crush. The loop stays intact until a gate arrives, then falls apart in time.
2. Hold **Stut** with the mouse while the loop plays. Turn its small knob between holds: right gives shorter repeats, down to a buzz. Then hold **Rev** and press **Tape** while still holding it. The last pad pressed always wins. Let go of Tape and Reverse comes back.
3. Hold **Comb** or **Ring** together with a time pad. Colour pads stack on whatever the time pad does. Let go of Comb and its ring dies away instead of stopping.
4. Turn **Chaos** up. KAPUTT starts grabbing random pads on the sixteenth notes, for one, two or four steps at a time. Your own pads and gates still work over it.

## In a composition

KAPUTT keeps the last twelve seconds of what you patch into it, so put it where a whole groove passes: after a drum mix, or on the bus that also carries a melody. Patch the same clock that drives your sequencers into CLK so stutters, tape stops and gate chops fall on the beat.

For a drill'n'bass part, add a GATE SEQ with Gate % at 100 so that consecutive steps tie into one long press. Its tracks can hold Stutter and Scramble before each snare fill. Send a slow LFO into Chaos CV to make the breakage grow and recede across several bars. Keep the bass outside KAPUTT to hold the low end steady.

## Panel reference

Each pad is a button that is active while held, with its amount knob in the corner. The pad's tinted fill and the readout at its top right show the amount. The eight time pads replace what you hear, and only the most recently pressed one sounds. The four colour pads stack on top.

### Controls

| Panel | What it does |
| --- | --- |
| Tempo (`tempo`) | Sets the internal sixteenth-note clock, 40–240 BPM, while CLK is empty. With CLK patched, KAPUTT measures the time between pulses instead. |
| Chaos (`chaos`) | How often KAPUTT presses random pads by itself, from never to almost every step. It holds each pad for one, two or four sixteenths with a random amount. |
| Stut (`stutter`), amount (`amtStutter`) | Repeats the slice just played. Amount sets the slice from 1/8 to 1/128 note. |
| Rtch (`ratchet`), amount (`amtRatchet`) | Repeats one sixteenth from the press, shorter on every pass until it buzzes. Amount sets the shortening from ×0.92 to ×0.50 per pass. |
| Rev (`reverse`), amount (`amtReverse`) | Plays backwards from the press at ½, 1 or 2× speed. |
| Tape (`tape`), amount (`amtTape`) | Slows to a stop like a tape machine switched off, over 1 bar down to 1/16 note. |
| Scrm (`scramble`), amount (`amtScramble`) | Plays slices of the last bar out of order, some backwards. Amount sets slices from 1/8 to 1/64 note. |
| Frz (`freeze`), amount (`amtFreeze`) | Holds a grain from just before the press, sometimes an octave up or down. Amount sets the grain from 260 ms down to 14 ms. |
| Skip (`skip`), amount (`amtSkip`) | Jumps forward in short loops like a scratched disc. Amount sets fragments from 140 ms down to 10 ms. |
| Slow (`slow`), amount (`amtSlow`) | Plays from the press at ¾, ½ or ¼ speed, which also lowers the pitch. |
| Comb (`comb`), amount (`amtComb`) | Resonates on a note of A minor pentatonic, from A1 to G5. Its ring dies away after you let go. |
| Ring (`ring`), amount (`amtRing`) | Ring modulation from 30 Hz to 4 kHz, a quarter-cycle apart on left and right. |
| Crsh (`crush`), amount (`amtCrush`) | Lowers the bit depth and sample rate, from light grit to very coarse. |
| Gate (`gate`), amount (`amtGate`) | Chops the sound in time with the bar, from 1/4 to 1/32 note. |

### Inputs

| Jack | Signal | What it does |
| --- | --- | --- |
| In L (`inL`), In R (`inR`) | Audio · ±5 V | What KAPUTT records and breaks. In R follows In L until you patch it, for mono sources. |
| Clk (`clk`) | Trigger · 0 to 10 V | One pulse per sixteenth note, rising above 2.5 V. Sets the length of a step for every effect measured in notes, for Chaos and for the bar that Gate chops to. |
| Chaos (`chaosCv`) | Control voltage · ±5 V | Added to the Chaos knob: +5 V takes it from wherever it is to full, −5 V to zero. |
| Pad gates (`gStutter`, `gRatchet`, `gReverse`, `gTape`, `gScramble`, `gFreeze`, `gSkip`, `gSlow`, `gComb`, `gRing`, `gCrush`, `gGate`) | Gate · 0 to 10 V | One per pad, labelled like the pads. A gate above 1 V holds the pad just as your hand would, and it lets go below 0.5 V. Pads, gates and Chaos each hold a pad independently, so you can play over a sequencer. |

### Outputs

| Jack | Signal | What it does |
| --- | --- | --- |
| Out L, Out R (`outL`, `outR`) | Audio · ±5 V | The broken stereo signal. With no pad held it is the input, rounded off gently near the top of its range so stacked effects cannot exceed ±5 V. |

### Lights

The light under GLITCH flashes on each sixteenth note. Each pad has its own light and fills with its colour while it is held by a hand, a gate or Chaos. The panel is black in the rack's dark theme and paper-faced in its light theme.

## Design background

KAPUTT is the rack version of Nader Cserny's browser glitch machine. It reads a rolling recording back in the wrong way, as the producers of glitch and drill'n'bass did with edited breaks and skipping CDs. The DSP matches the web instrument sample for sample. [Kaputt project page](https://nader.io/projects/kaputt/) · [Kaputt, breaking sound on purpose](https://nader.io/posts/kaputt-breaking-sound-on-purpose/)

[Research and implementation notes](../../research/modules/kaputt.md)
