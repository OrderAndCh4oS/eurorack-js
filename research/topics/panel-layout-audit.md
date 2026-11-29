# Rack panel layout audit

## Industrial knob spacing

The spacing review uses production commit `1b3c5e7` as its baseline. Its 520 HP layout put knob rims less than 8 CSS pixels apart on 32 module types. Some orange rings touched. Separate checks placed modules side by side to find close pairs across seams.

Measure the gap between the **painted edges** of resting knobs, including both orange rings, at native rack size. A rotated knob's DOM bounding rectangle includes transparent corners. Use the distance between dial centers minus their painted radii. The regression renders Industrial light and dark and checks combinations of neighbouring modules.

The minimum measured gap increased from 0 to **8 px** within modules and from 2 to **9.01 px** across panel seams. All 94 panel widths were retained. On 2 HP panels, a smaller painted face preserves the original 32 px drag target and leaves space on both sides for a neighbouring dial. The examples show how the wider panels reuse vertical space for controls that used to compete for the same row. [Industrial light comparison](panel-layout-images/spacing-light.webp) · [Industrial dark comparison](panel-layout-images/spacing-dark.webp)

## Earlier width review

The baseline is production commit `c0cfe7a`. The review covers one default instance of every built-in module. The spacer contributes its default width of 4 HP. Its selectable 1–84 HP range is independent of the totals below.

Panels were rendered at native CSS pixel size in Chromium. The review compared the Industrial and plain panels in light and dark modes, with additional views of the Gate Seq editor and both Slice Sampler players. Each panel was checked for readable labels, control and jack spacing, working pointer targets and dropdown option fit. Real instrument displays, editing surfaces and joystick travel informed the choice to keep some widths.

Fifty-four of the 94 modules became narrower. A rack holding one of each went from 652 to 520 HP, saving 132 HP. The final panels retained all 1,197 control and port targets and the original knob and jack diameters. All 94 DSP factories, patch parameter domains and port contracts matched the production baseline.

## Before and after

Each image shows the original panels in the top row and their revised layouts directly below at the same scale.

- [MIDI-CV through SWING](panel-layout-images/01.webp) · [BURST through QUANT](panel-layout-images/02.webp) · [ARP through LOGIC](panel-layout-images/03.webp)
- [MULT through PLUCK](panel-layout-images/04.webp) · [VCF through RND](panel-layout-images/05.webp) · [ENVF through TAPE](panel-layout-images/06.webp)
- [VERB through SHIMMER](panel-layout-images/07.webp) · [DB through KICK](panel-layout-images/08.webp) · [SNARE through REC](panel-layout-images/09.webp)
- [CV REC through FOLD PERC](panel-layout-images/10.webp) · [DJ FILTER through BD9](panel-layout-images/11.webp) · [CLAP through STRIP](panel-layout-images/12.webp)

## Module decisions

| Module | Before | After | Layout decision |
| --- | ---: | ---: | --- |
| `midi-cv` | 4 HP | 3 HP | Three knobs already form a single column. Two pairs put pitch beside gate and velocity beside modulation. |
| `midi-4` | 6 HP | 4 HP | Two columns of channel controls and four pitch/gate pairs use the space between the old top controls and bottom sockets. |
| `midi-cc` | 4 HP | 3 HP | The existing five-knob column needs only one knob width. Two adjacent pairs keep the four CV outlets together. |
| `midi-clk` | 2 HP | 2 HP | The single knob and three stacked sockets already fill the narrowest standard rail. The M‑CLK heading needs tighter tracking in the plain skin. |
| `midi-drum` | 8 HP | 4 HP | Two columns of MIDI note controls above a three-column trigger bank replace the large empty center. |
| `clk` | 2 HP | 2 HP | Rate, Pause and the three sockets already occupy one 2 HP control column. |
| `div` | 4 HP | 2 HP | Stacking the two rate outputs and three input sockets beneath the two ratio knobs uses the tall blank center. |
| `swing` | 4 HP | 3 HP | Four vertically stacked knobs fit above paired swung/straight, clock/reset and swing/human sockets. |
| `burst` | 8 HP | 6 HP | Two rows of three controls keep the six burst settings above the three cycle switches and labeled socket groups. |
| `gate-delay` | 6 HP | 4 HP | A two-by-two delay/length control bank and paired channel sockets replace the single wide row and unused center. |
| `cascade` | 6 HP | 4 HP | The two central knobs and reset action fit above a two-by-two output bank and three clock inputs. |
| `lfo` | 4 HP | 3 HP | The rate/wave column and switch sit above two output sockets and three inputs in two columns. |
| `quad-lfo` | 8 HP | 4 HP | Three controls fit over two-by-two banks of phase outputs and FM, reset and hold inputs. |
| `nse` | 2 HP | 2 HP | The existing rate, VCA switch and two jacks already use a single 2 HP column. |
| `sh` | 4 HP | 3 HP | Two rate knobs remain stacked. The two output sockets and two pairs of inputs line up by channel. |
| `quant` | 4 HP | 3 HP | The scale and transpose controls are already vertical. An output pair and centered input fit a narrower strip. |
| `arp` | 4 HP | 3 HP | Three knobs and the octave switch sit over a pair of outputs and two pairs of trigger and note inputs. |
| `changes` | 8 HP | 4 HP | Four harmony controls fit a two-by-two bank. The three outputs share a row above paired control inputs. |
| `refrain` | 12 HP | 12 HP | The active/next seed readouts and four independent lane buttons use the width. A 10 HP trial shortened every mutation target. |
| `seq` | 6 HP | 4 HP | Eight steps and gate buttons occupy two slim columns. Aligning each gate with its numbered knob preserves direct step selection. |
| `prob-seq` | 14 HP | 14 HP | Four step cards per row retain their value text and selection areas. The condition menu and step editor use the full width below. |
| `seq-switch` | 6 HP | 4 HP | The common input and output and four channel input/output pairs can share a two-column socket field, with clock and reset at the top. |
| `euclid` | 4 HP | 3 HP | Three vertical controls need one knob width. Pair clock/reset and length/hits under the trigger outlet. |
| `logic` | 4 HP | 2 HP | There are no knobs. Two output jacks and four labeled inputs fit one accessible vertical column. |
| `mult` | 4 HP | 2 HP | There are no knobs. Two groups of three outputs and two inputs fit a single 2 HP column. |
| `matrix` | 8 HP | 8 HP | Sixteen knobs form a true four-by-four routing matrix. Four switches and separate four-jack banks align with the matrix. |
| `joystick` | 10 HP | 10 HP | The 106 px square gesture pad and six transport buttons set the useful width. Tighter vertical gutters recover the four clipped input captions. |
| `vco` | 4 HP | 3 HP | The three performance knobs remain in one column. Waveform outputs and modulation inputs can sit in pairs. |
| `wavetable` | 8 HP | 4 HP | Seven selector and shaping knobs fit paired rows. Six labeled signal sockets can fill a compact bank below both switches. |
| `complex-vco` | 12 HP | 6 HP | Two tuning controls lead the modulation trimmers. Three columns of sockets can carry all five oscillator outputs and nine inputs below the switches. |
| `ensemble-vco` | 16 HP | 10 HP | The tuning and mode banks have substantial horizontal gaps. Two rows of five CV jacks and wrapped edit actions preserve each control. |
| `pluck` | 6 HP | 4 HP | Two knob columns and two labeled socket columns fill the former gap between the excitation switch and jack bank. |
| `vcf` | 4 HP | 4 HP | LP, BP and HP share their own output section above three inputs. At 3 HP the sixth jack extends past the lower rail. |
| `lpg` | 6 HP | 6 HP | Level and Damp stay side by side above the three directly accessible VCA/Combo/LP buttons. At 4 HP the mode strip and the last two inputs cross the panel boundary. |
| `formant` | 6 HP | 4 HP | Place the five vowel controls in two columns and group the audio and modulation jacks so both stereo pairs remain visible. |
| `resbank` | 14 HP | 10 HP | Keep each frequency, structure, brightness, damping and position control beside its attenuverter. Stack the two excitation jacks alongside the two three-column signal groups. |
| `fold` | 4 HP | 3 HP | The two full-size fold and symmetry knobs already form a vertical pair. Stacking the three inputs below the output frees a rail unit. |
| `ring` | 4 HP | 2 HP | Mix is the only knob. Place X and Y in the available vertical space beneath the output. |
| `vocoder` | 10 HP | 6 HP | Two columns hold the seven analysis, synthesis and mix controls. The output and four input jacks remain physically separate. |
| `rnd` | 4 HP | 3 HP | The three controls already form a vertical strip. Put Step, Smoothed and Gate above the clock input in the same patching column. |
| `envf` | 4 HP | 3 HP | Threshold, gain and slope already share a vertical axis. The envelope and inverted-envelope outputs fit in a vertical pair. |
| `func` | 8 HP | 6 HP | Keep Rise, Fall and Curve in one row above Cycle. The four output jacks and three modulation jacks keep separate rows. |
| `adsr` | 6 HP | 4 HP | Pair Attack/Decay and Sustain/Release above a two-column patch field for triggers, modulation and outputs. |
| `vca` | 4 HP | 4 HP | The two channel gain knobs sit above two output jacks and two input/CV pairs. At 3 HP the pairs wrap, and CV 2 crosses the lower rail. |
| `atten` | 4 HP | 4 HP | Four full-size gain and offset knobs already occupy a vertical strip, with matched pairs of inputs and outputs below. The lower pair falls outside a 3 HP panel. |
| `slew` | 4 HP | 4 HP | Both channels retain side-by-side slew and CV patch pairs. A 3 HP panel wraps every pair and clips the second CV input. |
| `dly` | 4 HP | 4 HP | Three full-size knobs share one axis. Keeping 4 HP preserves access to the four input jacks under the dedicated output. |
| `tape` | 10 HP | 8 HP | Keep the nine trim pots, transport menu, three head choices and both existing jack groups. The narrower columns bring stereo inputs and outputs closer together. |
| `verb` | 4 HP | 4 HP | A two-column reverb control bank sits above the full Hall/Room/Plate menu. The stereo audio pairs and mix CV occupy the available lower width. |
| `chorus` | 6 HP | 4 HP | Rate, Depth and Mix can form a single accessible column above the existing left/right audio pairs. |
| `phaser` | 6 HP | 4 HP | Use a vertical column of four full-size knobs above the stereo inputs and outputs, matching the adjacent compact stereo effects. |
| `flanger` | 6 HP | 4 HP | Use a vertical column of four full-size knobs above the stereo pairs. Feedback and Mix remain separate controls. |
| `crush` | 4 HP | 4 HP | Bits, Rate, Tone and Mix are already stacked, leaving only the width needed to patch each stereo pair. |
| `loop` | 6 HP | 6 HP | The four transport modes, record button, three small pots and dedicated clear action form a performance surface. At 4 HP the outer modes, pots and jacks cross the edges. |
| `granulita` | 10 HP | 8 HP | Retain both grain mode menus and all seven full-size knobs. Place the seven CV inputs in their own jack bank beside the stereo and Hit jacks so their captions clear the lower rail. |
| `shimmer` | 16 HP | 10 HP | Arrange the ten controls in two full-width rows of five. Group the eleven jacks by audio, space and pitch/mix so freeze and clear remain accessible together. |
| `db` | 4 HP | 4 HP | Two independent twelve-segment meters need horizontal separation. Keep the mode/hold switches and stereo through ports paired beneath the display. |
| `pwm` | 4 HP | 3 HP | The pulse-width and modulation controls are already vertical. The normal and inverted outputs and both inputs can occupy a single patching column. |
| `turing` | 8 HP | 4 HP | Preserve the left-to-right eight-bit register display; fold its three controls under the lamps and keep clock, lock CV and the two outputs paired. |
| `ochd` | 4 HP | 4 HP | Eight distinguishable output jacks already fill four paired rows above the CV input. Shrinking the width would require a single tall patch column. |
| `chaos` | 8 HP | 4 HP | Rate, Character and Depth fit above two rows of Lorenz coordinates and lobe output, keeping the three input jacks beneath. |
| `cmp2` | 8 HP | 6 HP | Pair Shift and Size once per comparator, then give comparator outputs and the four logic outputs their own four-jack rows. The input rows keep one comparator per row. |
| `comp` | 8 HP | 8 HP | Eight knobs, five mode or detector controls and twelve jacks already fill the panel. The two adjacent menus and independent signal/meters patch columns need their current width. |
| `kick` | 4 HP | 4 HP | Four full-size controls, the Beater model selector and six jacks occupy most of the panel. Keeping two patch columns leaves a reachable trigger and velocity pair. |
| `snare` | 4 HP | 4 HP | The three large knobs already form one column. Two columns of jacks fit beneath the Shell switch without wrapping. |
| `hat` | 3 HP | 3 HP | The three-knob stack leaves room for two adjacent trigger inputs. A narrower panel would overlap this pair. |
| `mix` | 4 HP | 4 HP | Each of the four level knobs has a clear drag area. The two-by-two input bank uses the width below them. |
| `scope` | 16 HP | 16 HP | The two-channel trace and six acquisition controls use the width. A smaller screen would shorten the visible trace. |
| `spectrum` | 12 HP | 12 HP | The horizontal display separates frequency peaks and carries frequency tick marks. The controls already sit below it. |
| `plot` | 12 HP | 12 HP | The graph uses the width for waveform detail and statistics. Copy, Save and Plot remain individually accessible. |
| `spectrogram` | 14 HP | 14 HP | The display uses its horizontal span for time history. The frequency and time legends remain legible. |
| `rec` | 4 HP | 4 HP | The large record button, elapsed-time readout and two pairs of jacks each set a useful lower width. |
| `cv-rec` | 12 HP | 10 HP | The two recording lanes sit side by side with their own CV and gate jacks. The four transport buttons form two pairs above the lanes. |
| `pitch-track` | 6 HP | 4 HP | Min Level and Smooth already stack. Moving their two outputs together below the range switch frees two HP. |
| `midi-out` | 4 HP | 3 HP | Pitch, Gate and Velocity stack beneath the channel knob. Each cable has a separate vertical position. |
| `out` | 3 HP | 3 HP | The centered volume knob and stereo meters fit above the two audio inputs. At two HP the volume knob would reach the panel edge. |
| `octo-send` | 6 HP | 4 HP | Two sockets per row keep lanes 1–8 in the same order. The shorter OCTO TX header leaves room for the square link socket and readable numbering. |
| `octo-receive` | 6 HP | 4 HP | OCTO RX mirrors the sending panel, with two numbered sockets per row and LINK below the divider. |
| `gate-seq` | 16 HP | 16 HP | Four steps per row, the editable settings tabs and ten lower sockets occupy the working width. These are live recording and performance controls. |
| `fold-perc` | 16 HP | 10 HP | Pitch, Attack, Decay and Damp share one row. The four timbre controls share another. The dedicated Strike/Audio group remains beside the nine modulation jacks. |
| `dj-filter` | 12 HP | 8 HP | A full-size Sweep sits over four trims. Stereo inputs and outputs flank the modulation block so a performer can find either end of the stereo path. |
| `slice-sampler` | 16 HP | 16 HP | Both player tabs need a usable waveform editor, cut controls, native menus, and two independent rows of jacks. |
| `mutes` | 10 HP | 8 HP | Each channel has its own vertical lane for its light, switch, hold button and three full-size jacks. Four stems fit across eight HP. |
| `spacer` | 4 HP | 4 HP | The filler already takes a user-selected width from 1 to 84 HP. Four HP here is the initial artwork sample. |
| `analog-vcf` | 8 HP | 6 HP | Cutoff is centered over two pairs of 28 px knobs. Stereo inputs, the three modulation jacks and stereo outputs each occupy an identifiable row. |
| `sat` | 6 HP | 6 HP | The five knobs and stereo pairs leave room for the full Overdrive menu label and arrow. Narrowing again would require abbreviating or clipping it. |
| `drone-voice` | 16 HP | 10 HP | The twelve full-size macro knobs form three rows of four. The engine switch is centered above the audio and modulation groups. |
| `bd9` | 6 HP | 6 HP | Its recently compacted three-column control grid keeps the centered Drive control above six patch points in two rows. |
| `clap` | 4 HP | 4 HP | At four HP the paired controls and jacks already fill the usable width, including the stereo output pair. |
| `snare-pro` | 6 HP | 6 HP | The paired sound-shaping rows and six inputs already use the width. The independent rim trigger remains easy to patch. |
| `anvil` | 8 HP | 8 HP | Four oscillator controls share a row above the envelope and noise knobs. Four modulation cables fit side by side. |
| `warm` | 6 HP | 6 HP | The six knobs and three jack rows already fit six HP. Both menus can show their longest option at the rack font size. |
| `tgate` | 4 HP | 4 HP | The shortened header, paired controls and two pairs of jacks already fit four HP. |
| `strip` | 4 HP | 4 HP | The preamp and EQ form a two-column stack above the audio and modulation jack pairs at four HP. |
