import { createRealFft } from '../../utils/fft.js';

/**
 * SPECTRUM - FFT Spectrum Analyzer Module
 *
 * Real-time frequency analysis for evaluating synthesis quality.
 * Uses FFT to display frequency content as a bar graph.
 *
 * Features:
 * - Real-time FFT analysis with configurable resolution
 * - Peak hold with adjustable decay
 * - Logarithmic or linear frequency scale
 * - Adjustable dB floor for dynamic range
 * - Passthrough audio output
 */

export default {
    id: 'spectrum',
    name: 'SPECTRUM',
    hp: 12,
    color: 'module-color-two',
    category: 'utility',
    diagnostics: { terminalInputs: ['audio'] },
    telemetry: { fields: ['magnitudes', 'peaks'], methods: ['getFFTSize', 'getSampleRate'] },

    css: `
        .spectrum-container {
            display: flex;
            flex-direction: column;
            gap: 4px;
            height: 100%;
            padding: 4px;
        }
        .spectrum-display-area {
            display: flex;
            flex-direction: column;
            align-items: center;
        }
        .spectrum-canvas {
            background: #0a0a14;
            border: 1px solid #2a1a4a;
            border-radius: 3px;
            width: 100%;
            margin-bottom: 8px;
        }
        .spectrum-controls {
            display: flex;
            flex-direction: row;
            gap: 4px;
            flex: 1;
        }
        .spectrum-io-column {
            display: flex;
            flex-direction: column;
            gap: 4px;
            align-items: center;
        }
        .spectrum-knob-column {
            display: flex;
            flex-direction: column;
            gap: 2px;
            flex: 1;
        }
        .spectrum-section-label {
            font-size: 8px;
            color: #888;
            text-transform: uppercase;
            text-align: center;
            margin-bottom: 2px;
        }
        .spectrum-led-row {
            display: flex;
            gap: 8px;
            justify-content: center;
            padding: 2px 0;
            margin-bottom: 8px;
        }
        .spectrum-knob-row {
            display: flex;
            gap: var(--control-column-gap);
            justify-content: center;
        }
        .spectrum-freq-labels {
            display: flex;
            justify-content: space-between;
            font-size: 7px;
            color: #666;
            padding: 0 2px;
            margin-top: -6px;
            margin-bottom: 4px;
        }
    `,

    createDSP({ sampleRate = 44100, bufferSize = 512 } = {}) {
        // FFT size - use power of 2 for efficient FFT
        const FFT_SIZE = 2048;
        const NUM_BINS = FFT_SIZE / 2;

        // Buffers for FFT
        const inputBuffer = new Float32Array(FFT_SIZE);
        const magnitudes = new Float32Array(NUM_BINS);
        const peaks = new Float32Array(NUM_BINS);
        peaks.fill(-100);
        const analyzer = createRealFft({ size: FFT_SIZE });

        let writeIndex = 0;

        function performFFT() {
            analyzer.analyzeCircular(inputBuffer, writeIndex, magnitudes);
        }

        const ownAudio = new Float32Array(bufferSize);
        const out = new Float32Array(bufferSize);

        return {
            params: {
                floor: 0.5,   // dB floor (0=-80dB, 1=-20dB)
                decay: 0.5,   // Peak decay rate
                scale: 0      // 0=log freq, 1=linear freq
            },
            inputs: { audio: ownAudio },
            outputs: { out },
            leds: { signal: 0 },

            // Expose for visualization and testing
            magnitudes,
            peaks,

            getFFTSize() { return FFT_SIZE; },
            getSampleRate() { return sampleRate; },

            binToFreq(bin) {
                return bin * sampleRate / FFT_SIZE;
            },

            freqToBin(freq) {
                return Math.round(freq * FFT_SIZE / sampleRate);
            },

            process() {
                const input = this.inputs.audio;

                // Accumulate samples into FFT input buffer
                for (let i = 0; i < input.length; i++) {
                    const sample = Number.isFinite(input[i]) ? input[i] : 0;
                    out[i] = sample;
                    inputBuffer[writeIndex] = sample;
                    writeIndex = (writeIndex + 1) % FFT_SIZE;
                }

                // Perform FFT when buffer is ready (every FFT_SIZE/bufferSize calls)
                // For simplicity, run FFT every process call with overlapping windows
                performFFT();

                // Update peaks with decay
                // Higher Decay = faster fall. Expressing release in dB/second
                // keeps the display response invariant across render quanta.
                const decayParam = Number.isFinite(this.params.decay)
                    ? Math.max(0, Math.min(1, this.params.decay))
                    : 0.5;
                const releaseDb = (2 + decayParam * 58) * input.length / sampleRate;
                for (let i = 0; i < NUM_BINS; i++) {
                    peaks[i] = Math.max(magnitudes[i], peaks[i] - releaseDb);
                }

                // LED shows signal presence
                let maxAbs = 0;
                for (let i = 0; i < input.length; i++) {
                    const abs = Math.abs(out[i]);
                    if (abs > maxAbs) maxAbs = abs;
                }
                this.leds.signal = Math.min(1, maxAbs / 10); // +-10V range

                // Reset input if replaced by routing
            },

            reset() {
                inputBuffer.fill(0);
                magnitudes.fill(0);
                peaks.fill(-100);
                writeIndex = 0;
                ownAudio.fill(0);
                out.fill(0);
                this.leds.signal = 0;
            }
        };
    },

    render(container, { instance, toolkit, onParamChange }) {
        const getModule = instance.getModule;

        const mainContainer = document.createElement('div');
        mainContainer.className = 'spectrum-container';

        // === TOP: Display ===
        const displayArea = document.createElement('div');
        displayArea.className = 'spectrum-display-area';

        // LED indicator
        const ledRow = document.createElement('div');
        ledRow.className = 'spectrum-led-row';
        const signalLed = toolkit.createLED({ id: 'signal', color: 'green' });
        ledRow.appendChild(signalLed);
        displayArea.appendChild(ledRow);

        // Canvas for spectrum display
        const canvas = toolkit.createCanvas({
            width: 180,
            height: 100,
            className: 'spectrum-canvas'
        });
        const ctx = canvas.getContext('2d');
        displayArea.appendChild(canvas);

        // Frequency labels
        const freqLabels = document.createElement('div');
        freqLabels.className = 'spectrum-freq-labels';
        freqLabels.innerHTML = '<span>20</span><span>100</span><span>1k</span><span>10k</span><span>20k</span>';
        displayArea.appendChild(freqLabels);

        mainContainer.appendChild(displayArea);

        // === BOTTOM: Controls ===
        const controls = document.createElement('div');
        controls.className = 'spectrum-controls';

        // I/O column
        const ioColumn = document.createElement('div');
        ioColumn.className = 'spectrum-io-column';

        const inLabel = document.createElement('div');
        inLabel.className = 'spectrum-section-label';
        inLabel.textContent = 'IN';
        ioColumn.appendChild(inLabel);

        ioColumn.appendChild(toolkit.createJack({
            id: 'audio',
            label: 'Audio',
            direction: 'input',
            signal: 'audio'
        }));

        const outLabel = document.createElement('div');
        outLabel.className = 'spectrum-section-label';
        outLabel.textContent = 'OUT';
        ioColumn.appendChild(outLabel);

        ioColumn.appendChild(toolkit.createJack({
            id: 'out',
            label: 'Thru',
            direction: 'output',
            signal: 'audio'
        }));

        controls.appendChild(ioColumn);

        // Knob column
        const knobColumn = document.createElement('div');
        knobColumn.className = 'spectrum-knob-column';

        const knobRow1 = document.createElement('div');
        knobRow1.className = 'spectrum-knob-row';

        knobRow1.appendChild(toolkit.createKnob({
            id: 'floor',
            label: 'Floor',
            param: 'floor',
            value: 0.5,
            min: 0,
            max: 1,
            onChange: (value) => onParamChange('floor', value)
        }));

        knobRow1.appendChild(toolkit.createKnob({
            id: 'decay',
            label: 'Decay',
            param: 'decay',
            value: 0.5,
            min: 0,
            max: 1,
            onChange: (value) => onParamChange('decay', value)
        }));

        knobColumn.appendChild(knobRow1);

        const knobRow2 = document.createElement('div');
        knobRow2.className = 'spectrum-knob-row';

        knobRow2.appendChild(toolkit.createSwitch({
            id: 'scale',
            label: 'Log/Lin',
            param: 'scale',
            value: 0,
            onChange: (value) => {
                const mod = getModule ? getModule() : null;
                if (mod && mod.instance) {
                    mod.instance.params.scale = value;
                }
                onParamChange('scale', value);
            }
        }));

        knobColumn.appendChild(knobRow2);
        controls.appendChild(knobColumn);

        mainContainer.appendChild(controls);
        container.appendChild(mainContainer);

        function drawSpectrum() {
            const width = canvas.width;
            const height = canvas.height;

            // Clear
            ctx.fillStyle = '#0a0a14';
            ctx.fillRect(0, 0, width, height);

            // Draw grid lines
            ctx.strokeStyle = '#1a1a2a';
            ctx.lineWidth = 0.5;

            // Horizontal dB lines
            for (let db = -60; db <= 0; db += 20) {
                const y = height * (1 - (db + 80) / 80);
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(width, y);
                ctx.stroke();
            }

            const mod = getModule ? getModule() : null;
            const dsp = mod ? mod.instance : null;

            if (!dsp) {
                ctx.fillStyle = '#444';
                ctx.font = '10px monospace';
                ctx.textAlign = 'center';
                ctx.fillText('START AUDIO', width / 2, height / 2);
                return;
            }

            const magnitudes = dsp.magnitudes;
            const peaks = dsp.peaks;
            const numBins = magnitudes.length;
            const isLog = dsp.params.scale === 0;

            // dB floor: 0=-80dB, 1=-20dB
            const floorDb = -80 + dsp.params.floor * 60;
            const rangeDb = 0 - floorDb;

            // Number of display bars
            const numBars = 64;
            const barWidth = width / numBars - 1;

            // Map bins to bars
            const sampleRate = dsp.getSampleRate();
            const fftSize = dsp.getFFTSize();
            const nyquist = sampleRate / 2;

            for (let bar = 0; bar < numBars; bar++) {
                let startFreq, endFreq;

                if (isLog) {
                    // Logarithmic frequency scale (20Hz to 20kHz)
                    const minLog = Math.log10(20);
                    const maxLog = Math.log10(20000);
                    const logRange = maxLog - minLog;
                    startFreq = Math.pow(10, minLog + (bar / numBars) * logRange);
                    endFreq = Math.pow(10, minLog + ((bar + 1) / numBars) * logRange);
                } else {
                    // Linear frequency scale
                    startFreq = (bar / numBars) * nyquist;
                    endFreq = ((bar + 1) / numBars) * nyquist;
                }

                // Find max magnitude in this frequency range
                const startBin = Math.max(1, Math.floor(startFreq * fftSize / sampleRate));
                const endBin = Math.min(numBins - 1, Math.ceil(endFreq * fftSize / sampleRate));

                let maxMag = -100;
                let maxPeak = -100;
                for (let bin = startBin; bin <= endBin; bin++) {
                    if (magnitudes[bin] > maxMag) maxMag = magnitudes[bin];
                    if (peaks[bin] > maxPeak) maxPeak = peaks[bin];
                }

                // Normalize to display range
                const normMag = Math.max(0, Math.min(1, (maxMag - floorDb) / rangeDb));
                const normPeak = Math.max(0, Math.min(1, (maxPeak - floorDb) / rangeDb));

                const x = bar * (width / numBars);
                const barHeight = normMag * height;
                const peakY = height - normPeak * height;

                // Draw bar with gradient
                const gradient = ctx.createLinearGradient(0, height, 0, 0);
                gradient.addColorStop(0, '#2a4a2a');
                gradient.addColorStop(0.5, '#4a8a4a');
                gradient.addColorStop(0.8, '#8aca4a');
                gradient.addColorStop(1, '#cafa4a');

                ctx.fillStyle = gradient;
                ctx.fillRect(x, height - barHeight, barWidth, barHeight);

                // Draw peak line
                ctx.fillStyle = '#ff8844';
                ctx.fillRect(x, peakY - 1, barWidth, 2);
            }

            // Draw dB scale on left
            ctx.fillStyle = '#666';
            ctx.font = '8px monospace';
            ctx.textAlign = 'left';
            for (let db = -60; db <= 0; db += 20) {
                const y = height * (1 - (db - floorDb) / rangeDb);
                if (y > 10 && y < height - 5) {
                    ctx.fillText(`${db}`, 2, y + 3);
                }
            }

        }

        drawSpectrum();
        toolkit.animate(drawSpectrum);
    },

    ui: {
        leds: ['signal'],
        knobs: [
            { id: 'floor', label: 'Floor', param: 'floor', min: 0, max: 1, default: 0.5 },
            { id: 'decay', label: 'Decay', param: 'decay', min: 0, max: 1, default: 0.5 }
        ],
        switches: [
            { id: 'scale', label: 'Log/Lin', param: 'scale', default: 0 }
        ],
        inputs: [
            { id: 'audio', label: 'Audio', port: 'audio', signal: 'audio' }
        ],
        outputs: [
            { id: 'out', label: 'Thru', port: 'out', signal: 'audio' }
        ]
    }
};
