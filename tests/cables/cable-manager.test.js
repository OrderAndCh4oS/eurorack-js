import { describe, it, expect } from 'vitest';
import { createCablePath, getJackCenter } from '../../src/js/cables/cable-manager.js';

describe('cable-manager geometry helpers', () => {
    describe('createCablePath', () => {
        it('creates a cubic bezier path from start to end coordinates', () => {
            const path = createCablePath(10, 20, 150, 200);
            expect(path).toContain('M 10 20');
            expect(path).toContain('C');
            expect(path).toContain('150 200');
        });
    });

    describe('getJackCenter', () => {
        it('returns center coordinates from bounding rect', () => {
            const jack = document.createElement('div');
            jack.getBoundingClientRect = () => ({
                left: 100,
                top: 200,
                width: 20,
                height: 20
            });

            expect(getJackCenter(jack)).toEqual({ x: 110, y: 210 });
        });
    });
});
