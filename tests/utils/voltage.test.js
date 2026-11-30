import { describe, expect, it } from 'vitest';
import { softLimitBusAudio, softLimitVoltage } from '../../src/js/utils/voltage.js';

describe('softLimitVoltage', () => {
    it('is linear below the configured knee', () => {
        expect(softLimitVoltage(4.8, 5)).toBe(4.8);
        expect(softLimitVoltage(-9.6, 10)).toBe(-9.6);
    });

    it('smoothly bounds overload at the configured rail', () => {
        expect(softLimitVoltage(6, 5)).toBeGreaterThan(4.8);
        expect(softLimitVoltage(6, 5)).toBeLessThanOrEqual(5);
        expect(softLimitVoltage(-100, 10)).toBeGreaterThanOrEqual(-10);
    });

    it('turns invalid values into silence', () => {
        expect(softLimitVoltage(Number.NaN, 5)).toBe(0);
        expect(softLimitVoltage(Number.POSITIVE_INFINITY, 5)).toBe(0);
    });
});

describe('softLimitBusAudio', () => {
    it('has unity slope at the knee and stays bounded for finite machine extremes', () => {
        const knee = 4.5, step = .0001;
        expect(softLimitBusAudio(-0)).toBe(-0);
        expect(softLimitBusAudio(knee)).toBe(knee);
        expect((softLimitBusAudio(knee + step) - knee) / step).toBeCloseTo(1, 6);
        expect(softLimitBusAudio(Number.MAX_VALUE)).toBe(5);
        expect(softLimitBusAudio(-Number.MAX_VALUE)).toBe(-5);
        for (const x of [NaN, Infinity, -Infinity]) expect(softLimitBusAudio(x)).toBe(0);
    });
});
