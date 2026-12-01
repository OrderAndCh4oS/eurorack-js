import { describe, it, expect, beforeEach } from 'vitest';
import verbModule from '../../src/js/modules/verb/index.js';

// Helper to create VERB instance
const createVerb = (options = {}) => verbModule.createDSP(options);

describe('VERB (Reverb)', () => {
    let verb;

    beforeEach(() => {
        verb = createVerb();
    });

    describe('initialization', () => {
        it('should create a reverb with default params', () => {
            expect(verb.params.time).toBe(0.5);
            expect(verb.params.mix).toBe(0.5);
            expect(verb.params.damp).toBe(0.5);
        });

        it('should create stereo audio input buffers', () => {
            expect(verb.inputs.audioL).toBeInstanceOf(Float32Array);
            expect(verb.inputs.audioL.length).toBe(512);
            expect(verb.inputs.audioR).toBeInstanceOf(Float32Array);
            expect(verb.inputs.audioR.length).toBe(512);
        });

        it('should create CV input buffer for mix', () => {
            expect(verb.inputs.mixCV).toBeInstanceOf(Float32Array);
        });

        it('should create stereo output buffers', () => {
            expect(verb.outputs.outL).toBeInstanceOf(Float32Array);
            expect(verb.outputs.outL.length).toBe(512);
            expect(verb.outputs.outR).toBeInstanceOf(Float32Array);
            expect(verb.outputs.outR.length).toBe(512);
        });

        it('should have LED output', () => {
            expect(verb.leds).toBeDefined();
            expect(verb.leds.active).toBe(0);
        });

        it('should accept custom options', () => {
            const customVerb = createVerb({ sampleRate: 48000, bufferSize: 256 });
            expect(customVerb.outputs.outL.length).toBe(256);
            expect(customVerb.outputs.outR.length).toBe(256);
        });
    });

    describe('output range (audio +/-5V)', () => {
        it('should produce stereo output within audio range', () => {
            // Input a test signal
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.sin(i * 0.1) * 5;
                verb.inputs.audioR[i] = Math.sin(i * 0.1 + 0.5) * 5;
            }
            verb.params.mix = 1; // Full wet
            verb.process();

            const maxL = Math.max(...verb.outputs.outL);
            const minL = Math.min(...verb.outputs.outL);
            const maxR = Math.max(...verb.outputs.outR);
            const minR = Math.min(...verb.outputs.outR);

            expect(maxL).toBeLessThanOrEqual(5.5);
            expect(minL).toBeGreaterThanOrEqual(-5.5);
            expect(maxR).toBeLessThanOrEqual(5.5);
            expect(minR).toBeGreaterThanOrEqual(-5.5);
        });

        it('should approach the voltage rail without an overload discontinuity', () => {
            const smallVerb = createVerb({ bufferSize: 4 });
            smallVerb.onInputConnected('audioR');
            smallVerb.params.mix = 0;
            smallVerb.inputs.audioL.set([4.99, 5, 5.01, 6]);
            smallVerb.inputs.audioR.set([4.99, 5, 5.01, 6]);

            smallVerb.process();

            expect([...smallVerb.outputs.outL]).toEqual(
                [...smallVerb.outputs.outL].sort((a, b) => a - b)
            );
            expect(smallVerb.outputs.outL[2] - smallVerb.outputs.outL[1]).toBeLessThan(0.1);
            expect(smallVerb.outputs.outL.every(sample => sample <= 5)).toBe(true);
        });
    });

    describe('mono normalization', () => {
        it('should copy left input to right when right is empty', () => {
            // Only input to left channel
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.sin(i * 0.1) * 3;
            }
            verb.inputs.audioR.fill(0);

            verb.params.mix = 0; // Full dry to test normalization behavior
            verb.process();

            // Both outputs should have signal
            const hasOutputL = verb.outputs.outL.some(v => Math.abs(v) > 0.01);
            const hasOutputR = verb.outputs.outR.some(v => Math.abs(v) > 0.01);

            expect(hasOutputL).toBe(true);
            expect(hasOutputR).toBe(true);
        });

        it('should preserve a connected right channel through zero crossings', () => {
            verb.onInputConnected('audioR');
            verb.params.mix = 0;
            verb.inputs.audioL.fill(3);
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioR[i] = Math.sin(i * 0.1);
            }

            verb.process();

            for (let i = 0; i < 512; i++) {
                expect(verb.outputs.outR[i]).toBeCloseTo(verb.inputs.audioR[i], 5);
            }
        });

        it('should restore mono normalization when the right cable is removed', () => {
            verb.onInputConnected('audioR');
            verb.onInputDisconnected('audioR');
            verb.params.mix = 0;
            verb.inputs.audioL.fill(2);
            verb.inputs.audioR.fill(0);

            verb.process();

            expect(verb.outputs.outR.every(sample => sample === 2)).toBe(true);
        });
    });

    describe('time knob behavior', () => {
        it('decays faster at low time than high time', () => {
            const measureTail = time => {
                const instance = createVerb();
                instance.params.time = time;
                instance.params.mix = 1;
                instance.params.damp = 0.5;
                instance.inputs.audioL[0] = 5;
                let tailEnergy = 0;
                for (let i = 0; i < 30; i++) {
                    instance.process();
                    if (i >= 15) {
                        for (let s = 0; s < 512; s++) tailEnergy += Math.abs(instance.outputs.outL[s]);
                    }
                    instance.inputs.audioL.fill(0);
                    instance.inputs.audioR.fill(0);
                }
                return tailEnergy;
            };

            const shortTail = measureTail(0.1);
            const longTail = measureTail(0.9);
            expect(longTail).toBeGreaterThan(shortTail * 2);
            expect(longTail).toBeGreaterThan(0.5);
        });
    });

    describe('mix knob behavior', () => {
        it('should output only dry signal at mix = 0', () => {
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.sin(i * 0.1) * 3;
                verb.inputs.audioR[i] = Math.sin(i * 0.1 + 0.5) * 3;
            }

            verb.params.mix = 0; // Full dry
            verb.process();

            // Output should match input (dry only)
            for (let i = 0; i < 512; i++) {
                expect(verb.outputs.outL[i]).toBeCloseTo(verb.inputs.audioL[i], 1);
            }
        });

        it('should output only wet signal at mix = 1', () => {
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.sin(i * 0.1) * 3;
                verb.inputs.audioR[i] = Math.sin(i * 0.1 + 0.5) * 3;
            }

            verb.params.mix = 1; // Full wet
            verb.process();

            // Wet signal is processed, should be different from dry input
            const inputSum = verb.inputs.audioL.reduce((a, b) => a + b, 0);
            const outputSum = verb.outputs.outL.reduce((a, b) => a + b, 0);

            // Reverb changes the signal
            expect(Math.abs(inputSum - outputSum)).toBeGreaterThan(0.1);
        });

        it('blends dry and wet signals at mix = 0.5', () => {
            verb.params.mix = 0.5;
            verb.params.time = 0.8;
            verb.inputs.audioL[0] = 4;
            verb.process();

            expect(verb.outputs.outL[0]).toBeCloseTo(2, 1);
            verb.inputs.audioL.fill(0);
            let wetTail = 0;
            for (let b = 0; b < 8; b++) {
                verb.process();
                wetTail = Math.max(wetTail, ...verb.outputs.outL.map(Math.abs));
            }
            expect(wetTail).toBeGreaterThan(0.05);
        });
    });

    describe('damp, CV modulation, and LED indicators', () => {
        it('attenuates high-frequency tail energy more at high damp than low damp', () => {
            const hfEnergy = damp => {
                const instance = createVerb();
                instance.params.time = 0.8;
                instance.params.mix = 1;
                instance.params.damp = damp;
                for (let i = 0; i < 512; i++) {
                    instance.inputs.audioL[i] = (i % 2 === 0 ? 4 : -4);
                }
                let diffEnergy = 0;
                for (let b = 0; b < 15; b++) {
                    instance.process();
                    if (b >= 4) {
                        for (let i = 1; i < 512; i++) {
                            diffEnergy += Math.abs(instance.outputs.outL[i] - instance.outputs.outL[i - 1]);
                        }
                    }
                    instance.inputs.audioL.fill(0);
                }
                return diffEnergy;
            };

            expect(hfEnergy(0.1)).toBeGreaterThan(hfEnergy(0.9) * 1.2);
        });

        it('modulates wet/dry blend with mixCV', () => {
            for (let i = 0; i < 512; i++) verb.inputs.audioL[i] = 3;
            verb.params.mix = 0;
            verb.inputs.mixCV.fill(0);
            verb.process();
            const dryOut = verb.outputs.outL[0];

            const wetVerb = createVerb();
            for (let i = 0; i < 512; i++) wetVerb.inputs.audioL[i] = 3;
            wetVerb.params.mix = 0;
            wetVerb.inputs.mixCV.fill(5);
            wetVerb.process();
            const cvWetOut = wetVerb.outputs.outL[0];

            expect(dryOut).toBeCloseTo(3, 2);
            expect(cvWetOut).toBeCloseTo(1.5, 1);
        });

        it('lights active LED when processing loud signal', () => {
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.sin(i * 0.1) * 5;
            }
            verb.process();

            expect(verb.leds.active).toBeGreaterThan(0);
        });
    });

    describe('reset', () => {
        it('should clear reverb buffer on reset', () => {
            // Fill with signal
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.sin(i * 0.1) * 5;
                verb.inputs.audioR[i] = Math.sin(i * 0.1) * 5;
            }
            verb.params.time = 0.9;
            verb.params.mix = 1;
            for (let i = 0; i < 10; i++) {
                verb.process();
            }

            // Reset
            verb.reset();

            // Process with silence
            verb.inputs.audioL.fill(0);
            verb.inputs.audioR.fill(0);
            verb.process();

            // Output should be silent after reset
            const maxOutputL = Math.max(...verb.outputs.outL.map(Math.abs));
            const maxOutputR = Math.max(...verb.outputs.outR.map(Math.abs));
            expect(maxOutputL).toBeLessThan(0.01);
            expect(maxOutputR).toBeLessThan(0.01);
        });
    });

    describe('buffer integrity', () => {
        it('should fill entire output buffer without NaN', () => {
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.random() * 10 - 5;
                verb.inputs.audioR[i] = Math.random() * 10 - 5;
            }
            verb.process();

            expect(verb.outputs.outL.every(v => !isNaN(v))).toBe(true);
            expect(verb.outputs.outR.every(v => !isNaN(v))).toBe(true);
        });

        it('should not produce infinite values', () => {
            for (let i = 0; i < 512; i++) {
                verb.inputs.audioL[i] = Math.random() * 10 - 5;
                verb.inputs.audioR[i] = Math.random() * 10 - 5;
            }

            // Process many times with high time
            verb.params.time = 0.99;
            for (let i = 0; i < 100; i++) {
                verb.process();
            }

            expect(verb.outputs.outL.every(v => isFinite(v))).toBe(true);
            expect(verb.outputs.outR.every(v => isFinite(v))).toBe(true);
        });

        it('should handle silence without issues', () => {
            verb.inputs.audioL.fill(0);
            verb.inputs.audioR.fill(0);
            verb.process();

            expect(verb.outputs.outL.every(v => !isNaN(v))).toBe(true);
            expect(verb.outputs.outR.every(v => !isNaN(v))).toBe(true);
        });
    });
});

describe('wet injection and room controls', () => {
    it.each([-1, 1])('rejects constant excitation of sign %s after long decay', sign => {
        const dsp = createVerb({ sampleRate: 12000, bufferSize: 240 });
        Object.assign(dsp.params, { time: 1, mix: 1 });
        dsp.inputs.audioL.fill(sign * 0.25);
        let left = 0, right = 0;
        for (let n = 0; n < 500; n++) {
            dsp.process();
            if (n < 400) continue;
            for (let i = 0; i < 240; i++) {
                left += dsp.outputs.outL[i];
                right += dsp.outputs.outR[i];
            }
        }
        expect(Math.abs(left / 24000)).toBeLessThan(0.002);
        expect(Math.abs(right / 24000)).toBeLessThan(0.002);
    });

    function response(params) {
        const dsp = createVerb({ sampleRate: 10000, bufferSize: 8000 });
        Object.assign(dsp.params, { mix: 1, ...params });
        dsp.inputs.audioL[0] = 1;
        dsp.process();
        return dsp.outputs.outL;
    }

    it('delays both early and late reflections together and leaves neutral arrivals intact', () => {
        const dryRoom = response({});
        const delayed = response({ preDelay: 40 });
        expect(dryRoom.findIndex(v => v !== 0)).toBe(110);
        expect(delayed.findIndex(v => v !== 0)).toBe(510);
        for (let i = 0; i < 4000; i++) expect(delayed[i + 400]).toBeCloseTo(dryRoom[i], 6);
    });

    it('modulates the late tank while preserving first reflections and removes bass from injection', () => {
        const staticRoom = response({});
        const movingRoom = response({ modDepth: 1 });
        expect(movingRoom.slice(0, 200)).toEqual(staticRoom.slice(0, 200));
        expect(movingRoom.slice(2000, 4000)).not.toEqual(staticRoom.slice(2000, 4000));
        const rms = lowCut => {
            const dsp = createVerb({ sampleRate: 8000, bufferSize: 800 });
            Object.assign(dsp.params, { mix: 1, lowCut });
            for (let i = 0; i < 800; i++) dsp.inputs.audioL[i] = Math.sin(2 * Math.PI * 30 * i / 8000);
            for (let block = 0; block < 60; block++) dsp.process();
            return Math.sqrt(dsp.outputs.outL.reduce((s, v) => s + v*v, 0) / 800);
        };
        expect(rms(300)).toBeLessThan(rms(0) * 0.15);
    });
});

it('accepts fresh excitation on both channels after non-finite input samples', () => {
    const dsp = createVerb({ sampleRate: 12000, bufferSize: 1200 });
    dsp.onInputConnected('audioR');
    dsp.params.mix = 1;
    dsp.inputs.audioL[0] = NaN;
    dsp.inputs.audioR[0] = Infinity;
    dsp.process();
    dsp.inputs.audioL[0] = dsp.inputs.audioR[0] = 2;
    dsp.process();
    for (const buffer of Object.values(dsp.outputs)) {
        expect(Math.max(...buffer.map(Math.abs))).toBeGreaterThan(0.3);
        expect(buffer.every(Number.isFinite)).toBe(true);
    }
});

describe('Drum room algorithms', () => {
    function impulse(mode, preDelay, time = 0.5) {
        const sampleRate = 48000;
        const dsp = createVerb({ sampleRate, bufferSize: 128 });
        Object.assign(dsp.params, { mode, time, preDelay, mix: 1, damp: 0 });
        const left = new Float32Array(sampleRate), right = new Float32Array(sampleRate);
        dsp.inputs.audioL[0] = 1;
        for (let n = 0; n < sampleRate; n += 128) {
            dsp.process();
            left.set(dsp.outputs.outL, n);
            right.set(dsp.outputs.outR, n);
            dsp.inputs.audioL[0] = 0;
        }
        return [left, right];
    }
    function energy(a, start, stop) {
        return a.subarray(start, stop).reduce((s, x) => s + x*x, 0);
    }
    it.each([1, 2])('mode %i has short stereo reflections, adjustable decay and a calibrated pre-delay', mode => {
        const [l, r] = impulse(mode, 0, 0);
        const first = a => a.findIndex(x => Math.abs(x) > 0.00001);
        expect(first(l)).toBeGreaterThan(60);
        expect(first(l)).toBeLessThan(460);
        expect(l).not.toEqual(r);
        expect(first(impulse(mode, 40)[0]) - first(l)).toBe(1920);
        expect(energy(l, 19200, 28800)).toBeLessThan(energy(l, 0, 4800) * 0.00001);
        expect(energy(impulse(mode, 0, 1)[0], 4800, 9600)).toBeGreaterThan(10 * energy(l, 4800, 9600));
    });
    it('rolls off the dirty return and preserves its mono center', () => {
        const responses = [1, 2].map(mode => impulse(mode, 0)[0]);
        function bandEnergy(a, lo, hi) {
            let power = 0;
            for (let f = lo; f <= hi; f += 173) {
                let re = 0, im = 0;
                for (let i = 0; i < 4096; i++) {
                    const phase = 2 * Math.PI * f * i / 48000;
                    re += a[i] * Math.cos(phase);
                    im += a[i] * Math.sin(phase);
                }
                power += re*re + im*im;
            }
            return power;
        }
        const brightness = responses.map(a => bandEnergy(a, 13000, 16100) / bandEnergy(a, 900, 4000));
        expect(brightness[1]).toBeLessThan(brightness[0] * 0.35);
    });
});

it.each([1,2])('room %i returns full-scale dry audio transparently and finite wet output after a bad Mix CV sample', mode => {
    const dsp=createVerb({sampleRate:48000,bufferSize:128});
    Object.assign(dsp.params,{mode,mix:0});
    dsp.inputs.audioL.fill(4.99);
    dsp.process();
    expect(dsp.outputs.outL).toEqual(dsp.inputs.audioL);
    dsp.params.mix=1;
    dsp.inputs.mixCV[32]=NaN;
    dsp.process();
    expect(dsp.outputs.outL.every(Number.isFinite)).toBe(true);
});

it('reaches exact room dry level when Mix is automated back to zero', () => {
    const dsp=createVerb({sampleRate:48000,bufferSize:128});
    Object.assign(dsp.params,{mode:2,mix:1});
    dsp.inputs.audioL.fill(4.99); dsp.process();
    dsp.params.mix=0;
    for(let b=0;b<120;b++) dsp.process();
    expect(dsp.outputs.outL).toEqual(dsp.inputs.audioL);
});

it('treats a nonfinite Mix CV sample as zero during a Hall-to-room fade', () => {
    function transition(volts) {
        const dsp=createVerb({sampleRate:48000,bufferSize:128});
        dsp.inputs.audioL.fill(.5); dsp.process();
        dsp.params.mode=2;
        dsp.inputs.mixCV[32]=volts;
        dsp.process();
        return dsp.outputs.outL;
    }
    expect(transition(NaN)).toEqual(transition(0));
});
