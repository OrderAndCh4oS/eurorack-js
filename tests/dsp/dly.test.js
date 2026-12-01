import { describe, it, expect, beforeEach } from 'vitest';
import dlyModule from '../../src/js/modules/dly/index.js';

// Helper to create DLY instance
const createDLY = (options = {}) => dlyModule.createDSP(options);

describe('DLY (Delay)', () => {
    let dly;

    beforeEach(() => {
        dly = createDLY();
    });

    describe('initialization', () => {
        it('should create a delay with default params', () => {
            expect(dly.params.time).toBe(0.5);
            expect(dly.params.feedback).toBe(0.3);
            expect(dly.params.mix).toBe(0.5);
        });

        it('should create audio input buffer', () => {
            expect(dly.inputs.audio).toBeInstanceOf(Float32Array);
            expect(dly.inputs.audio.length).toBe(512);
        });

        it('should create CV input buffers', () => {
            expect(dly.inputs.timeCV).toBeInstanceOf(Float32Array);
            expect(dly.inputs.feedbackCV).toBeInstanceOf(Float32Array);
            expect(dly.inputs.mixCV).toBeInstanceOf(Float32Array);
        });

        it('should create output buffer', () => {
            expect(dly.outputs.out).toBeInstanceOf(Float32Array);
            expect(dly.outputs.out.length).toBe(512);
        });

        it('should have LED output', () => {
            expect(dly.leds).toBeDefined();
            expect(dly.leds.active).toBe(0);
        });

        it('should accept custom options', () => {
            const customDly = createDLY({ sampleRate: 48000, bufferSize: 256 });
            expect(customDly.outputs.out.length).toBe(256);
        });
    });

    describe('output range (audio ±5V)', () => {
        it('should produce output within audio range', () => {
            // Input a test signal
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.sin(i * 0.1) * 5;
            }
            dly.params.mix = 1; // Full wet
            dly.params.feedback = 0;
            dly.process();

            const max = Math.max(...dly.outputs.out);
            const min = Math.min(...dly.outputs.out);

            expect(max).toBeLessThanOrEqual(5.5);
            expect(min).toBeGreaterThanOrEqual(-5.5);
        });
    });

    describe('time knob behavior', () => {
        it('should delay signal by time amount', () => {
            // Create impulse at sample 0
            dly.inputs.audio.fill(0);
            dly.inputs.audio[0] = 5;

            dly.params.time = 0.01; // ~441 samples delay at 44100Hz
            dly.params.feedback = 0;
            dly.params.mix = 1; // Full wet

            // Process: the delayed impulse should appear after ~441 samples
            dly.process();

            // The output at sample 0 should be silent (delayed)
            expect(Math.abs(dly.outputs.out[0])).toBeLessThan(0.01);

            // The impulse should appear around sample 441 (within the 512-sample buffer)
            // Find the peak in the output
            let peakIndex = -1;
            let peakValue = 0;
            for (let i = 0; i < dly.outputs.out.length; i++) {
                if (Math.abs(dly.outputs.out[i]) > peakValue) {
                    peakValue = Math.abs(dly.outputs.out[i]);
                    peakIndex = i;
                }
            }

            // Peak should be near the expected delay time
            expect(peakIndex).toBeGreaterThan(400);
            expect(peakIndex).toBeLessThan(500);
            expect(peakValue).toBeGreaterThan(4); // Close to original 5V impulse
        });

        it('delays an impulse later at higher time settings', () => {
            const findDelay = time => {
                const instance = createDLY({ sampleRate: 1000, bufferSize: 1200 });
                instance.params.time = time;
                instance.params.feedback = 0;
                instance.params.mix = 1;
                instance.inputs.audio[0] = 5;
                instance.process();
                let bestIdx = -1, bestVal = 0;
                for (let i = 1; i < 1200; i++) {
                    if (Math.abs(instance.outputs.out[i]) > bestVal) {
                        bestVal = Math.abs(instance.outputs.out[i]);
                        bestIdx = i;
                    }
                }
                return { bestIdx, bestVal };
            };

            const shortDelay = findDelay(0.1);
            const longDelay = findDelay(0.8);
            expect(shortDelay.bestVal).toBeGreaterThan(4);
            expect(longDelay.bestVal).toBeGreaterThan(4);
            expect(longDelay.bestIdx).toBeGreaterThan(shortDelay.bestIdx + 500);
        });
    });

    describe('feedback knob behavior', () => {
        it('should have no repeats at zero feedback', () => {
            // Create impulse
            dly.inputs.audio.fill(0);
            dly.inputs.audio[0] = 5;

            dly.params.time = 0.01; // Very short delay
            dly.params.feedback = 0;
            dly.params.mix = 1;

            // Process many times
            let maxAfterFirst = 0;
            for (let i = 0; i < 50; i++) {
                dly.process();
                if (i > 5) {
                    maxAfterFirst = Math.max(maxAfterFirst, Math.max(...dly.outputs.out.map(Math.abs)));
                }
                dly.inputs.audio.fill(0);
            }

            // After initial delay, output should decay to near zero
            expect(maxAfterFirst).toBeLessThan(0.5);
        });

        it('should have multiple repeats with high feedback', () => {
            // Create impulse
            dly.inputs.audio.fill(0);
            dly.inputs.audio[0] = 5;

            dly.params.time = 0.01; // Short delay
            dly.params.feedback = 0.8;
            dly.params.mix = 1;

            // Process first buffer with impulse
            dly.process();
            dly.inputs.audio.fill(0);

            // Track outputs across multiple delay cycles
            // With 0.01 time, delay is ~441 samples, so each buffer of 512 samples
            // should see about 1 repeat
            let repeatCount = 0;
            let lastPeakBuffer = -10;

            for (let i = 0; i < 50; i++) {
                dly.process();
                const maxOut = Math.max(...dly.outputs.out.map(Math.abs));
                // Count significant peaks that are spaced apart (new repeats)
                if (maxOut > 0.1 && i - lastPeakBuffer > 0) {
                    repeatCount++;
                    lastPeakBuffer = i;
                }
            }

            // With high feedback, we should see multiple repeats
            expect(repeatCount).toBeGreaterThan(2);
        });

        it('sustains repeats much longer near max feedback than moderate feedback', () => {
            const tailPeak = feedback => {
                const instance = createDLY({ sampleRate: 1000, bufferSize: 100 });
                instance.params.time = 0.05;
                instance.params.feedback = feedback;
                instance.params.mix = 1;
                instance.inputs.audio[0] = 5;
                instance.process();
                instance.inputs.audio.fill(0);
                for (let b = 0; b < 15; b++) instance.process();
                return Math.max(...instance.outputs.out.map(Math.abs));
            };

            expect(tailPeak(0.95)).toBeGreaterThan(tailPeak(0.3) * 10);
        });
    });

    describe('mix knob behavior', () => {
        it('should output only dry signal at mix = 0', () => {
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.sin(i * 0.1) * 3;
            }

            dly.params.mix = 0; // Full dry
            dly.params.feedback = 0;
            dly.process();

            // Output should match input (dry only)
            for (let i = 0; i < 512; i++) {
                expect(dly.outputs.out[i]).toBeCloseTo(dly.inputs.audio[i], 1);
            }
        });

        it('should output only wet signal at mix = 1', () => {
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.sin(i * 0.1) * 3;
            }

            dly.params.time = 0.5;
            dly.params.mix = 1; // Full wet
            dly.params.feedback = 0;
            dly.process();

            // First buffer with no prior audio - wet should be different from input
            const inputSum = dly.inputs.audio.reduce((a, b) => a + b, 0);
            const outputSum = dly.outputs.out.reduce((a, b) => a + b, 0);

            // Wet signal is delayed, so sums should be different
            expect(Math.abs(inputSum - outputSum)).toBeGreaterThan(0.1);
        });

        it('blends dry and wet impulses equally at mix = 0.5', () => {
            const blend = createDLY({ sampleRate: 1000, bufferSize: 120 });
            blend.params.time = 0.05;
            blend.params.feedback = 0;
            blend.params.mix = 0.5;
            blend.inputs.audio[0] = 4;
            blend.process();

            expect(blend.outputs.out[0]).toBeCloseTo(2, 2);
            expect(blend.outputs.out[50]).toBeCloseTo(2, 2);
        });
    });

    describe('CV modulation', () => {
        it('maps the documented 0-5V Time CV across the full knob range', () => {
            const cvDelay = createDLY({ sampleRate: 1000, bufferSize: 1100 });
            cvDelay.params.time = 0;
            cvDelay.params.feedback = 0;
            cvDelay.params.mix = 1;
            cvDelay.inputs.timeCV.fill(5);
            cvDelay.inputs.audio[0] = 5;

            cvDelay.process();

            expect(Math.abs(cvDelay.outputs.out[500])).toBeLessThan(0.01);
            expect(Math.abs(cvDelay.outputs.out[1000])).toBeGreaterThan(4);
        });

        it('maps 5V Feedback CV from zero knob position to maximum repeats', () => {
            const cvDelay = createDLY({ sampleRate: 1000, bufferSize: 180 });
            cvDelay.params.time = 0.05;
            cvDelay.params.feedback = 0;
            cvDelay.params.mix = 1;
            cvDelay.inputs.feedbackCV.fill(5);
            cvDelay.inputs.audio[0] = 5;

            cvDelay.process();

            expect(Math.abs(cvDelay.outputs.out[50])).toBeGreaterThan(4);
            expect(Math.abs(cvDelay.outputs.out[100])).toBeGreaterThan(3);
        });

        it('maps 5V Mix CV from a dry knob position to fully wet', () => {
            const cvDelay = createDLY({ sampleRate: 1000, bufferSize: 80 });
            cvDelay.params.time = 0.05;
            cvDelay.params.feedback = 0;
            cvDelay.params.mix = 0;
            cvDelay.inputs.mixCV.fill(5);
            cvDelay.inputs.audio.fill(2);

            cvDelay.process();

            expect(Math.abs(cvDelay.outputs.out[0])).toBeLessThan(0.01);
            expect(cvDelay.outputs.out[50]).toBeCloseTo(2, 5);
        });

        it('declares the official unipolar CV input range', () => {
            for (const port of ['timeCV', 'feedbackCV', 'mixCV']) {
                expect(dlyModule.ui.inputs.find(input => input.port === port).voltage).toEqual({
                    min: 0,
                    max: 5,
                    normal: 0
                });
            }
        });
    });

    describe('LED indicators', () => {
        it('should update active LED based on signal', () => {
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.sin(i * 0.1) * 5;
            }
            dly.process();

            expect(dly.leds.active).toBeGreaterThan(0);
        });
    });

    describe('reset', () => {
        it('should clear delay buffer on reset', () => {
            // Fill with signal
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.sin(i * 0.1) * 5;
            }
            dly.params.feedback = 0.9;
            for (let i = 0; i < 10; i++) {
                dly.process();
            }

            // Reset
            dly.reset();

            // Process with silence
            dly.inputs.audio.fill(0);
            dly.process();

            // Output should be silent after reset
            const maxOutput = Math.max(...dly.outputs.out.map(Math.abs));
            expect(maxOutput).toBeLessThan(0.01);
        });

        it('clears inputs on reset without replacing their buffers', () => {
            const inputs = { ...dly.inputs };
            Object.values(dly.inputs).forEach(input => input.fill(3));

            dly.reset();

            for (const [port, input] of Object.entries(inputs)) {
                expect(dly.inputs[port]).toBe(input);
                expect(input.every(value => value === 0)).toBe(true);
            }
        });
    });

    describe('buffer integrity', () => {
        it('should fill entire output buffer without NaN', () => {
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.random() * 10 - 5;
            }
            dly.process();

            expect(dly.outputs.out.every(v => !isNaN(v))).toBe(true);
        });

        it('should not produce infinite values', () => {
            for (let i = 0; i < 512; i++) {
                dly.inputs.audio[i] = Math.random() * 10 - 5;
            }

            // Process many times with high feedback
            dly.params.feedback = 0.95;
            for (let i = 0; i < 100; i++) {
                dly.process();
            }

            expect(dly.outputs.out.every(v => isFinite(v))).toBe(true);
        });

        it('should handle silence without issues', () => {
            dly.inputs.audio.fill(0);
            dly.process();

            expect(dly.outputs.out.every(v => !isNaN(v))).toBe(true);
        });

        it('uses a continuous transfer through the positive output rail', () => {
            const rail = createDLY({ bufferSize: 4 });
            rail.params.mix = 0;
            rail.inputs.audio.set([4.99, 5, 5.01, 6]);

            rail.process();

            expect([...rail.outputs.out]).toEqual([...rail.outputs.out].sort((a, b) => a - b));
            expect(rail.outputs.out[2] - rail.outputs.out[1]).toBeLessThan(0.1);
            expect(rail.outputs.out.every(value => value <= 5)).toBe(true);
        });
    });
});
