import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEST_PATCHES } from '../../src/js/config/test-patches.js';
import { FACTORY_PATCHES } from '../../src/js/config/factory-patches.js';
import introductionDemo from '../../src/js/config/patches/demo-introduction.js';
import { paginateLocalPatches } from '../../src/js/patches/catalogue-state.js';

describe('patch catalogues', () => {
    it('keeps test patches clean and includes Introduction in FACTORY_PATCHES', () => {
        const tests = Object.keys(TEST_PATCHES);

        expect(tests.length).toBeGreaterThan(0);
        expect(tests.every(name => name.startsWith('Test - '))).toBe(true);
        expect(FACTORY_PATCHES).toEqual({
            ...TEST_PATCHES,
            [introductionDemo.name]: introductionDemo
        });
    });

    it('loads the test catalogue directly from every test-*.js patch file', () => {
        const source = readFileSync(resolve('src/js/config/test-patches.js'), 'utf8');
        const imports = [...source.matchAll(/from ['"]\.\/patches\/([^'"]+)['"]/g)]
            .map(match => match[1]);
        const testFiles = readdirSync(resolve('src/js/config/patches'))
            .filter(name => name.startsWith('test-') && name.endsWith('.js'));

        expect(imports.sort()).toEqual(testFiles.sort());
        expect(imports).toHaveLength(Object.keys(TEST_PATCHES).length);
        expect(source).not.toMatch(/from ['"].*(?:factory-patches|patches\/index|demo-)/);
    });

    it('keeps MIDI starter search links and page cursors valid after the rename', () => {
        const previousName = 'Test - Ableton Live';
        const starter = TEST_PATCHES['Test - MIDI In and Out'];
        const next = TEST_PATCHES['Test - Snare Only'];
        const options = { kind: 'tests', limit: 1 };
        const { nextCursor } = paginateLocalPatches([{ name: previousName }, next], options);
        for (const query of [previousName, starter.name]) {
            expect(paginateLocalPatches(Object.values(TEST_PATCHES), { ...options, query }).patches).toEqual([starter]);
        }
        expect(paginateLocalPatches([starter, next], { ...options, cursor: nextCursor }).patches).toEqual([next]);
    });
});
