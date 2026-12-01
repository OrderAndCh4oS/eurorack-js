import { afterEach, describe, expect, it, vi } from 'vitest';
import { compilePatchDescription } from '../../src/js/patch-script/compiler.js';
import {
    MAX_PATCH_SCRIPTS,
    MAX_PATCH_SCRIPT_SOURCE_BYTES,
    PATCH_SCRIPT_STORAGE_KEY,
    PatchScriptStore
} from '../../src/js/patch-script/storage.js';
import { highlightPatchScript } from '../../src/js/patch-script/syntax-highlighter.js';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('Batch 3: Patch Script persistence, bounds, and highlighter speed', () => {
    it('preserves corrupt browser script storage instead of overwriting it and surfaces quota errors', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const backing = new Map([[PATCH_SCRIPT_STORAGE_KEY, '{corrupt json']]);
        const storage = {
            getItem: key => backing.get(key) ?? null,
            setItem: vi.fn((key, value) => backing.set(key, value))
        };

        const corruptStore = new PatchScriptStore(storage);
        expect(corruptStore.corrupt).toBe(true);
        corruptStore.create('Recovery', 'patch()');
        expect(storage.setItem).not.toHaveBeenCalled();
        expect(backing.get(PATCH_SCRIPT_STORAGE_KEY)).toBe('{corrupt json');
        expect(corruptStore.lastError).toBeInstanceOf(Error);

        const quotaStorage = {
            getItem: () => null,
            setItem: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }
        };
        const quotaStore = new PatchScriptStore(quotaStorage);
        quotaStore.create('Big', 'patch()');
        expect(quotaStore.lastError?.name).toBe('QuotaExceededError');
    });

    it('bounds script source size and total script count while recycling staged agent patches', () => {
        const backing = new Map();
        const storage = {
            getItem: key => backing.get(key) ?? null,
            setItem: (key, value) => backing.set(key, value)
        };
        const store = new PatchScriptStore(storage);

        expect(() => store.create('Huge', 'a'.repeat(MAX_PATCH_SCRIPT_SOURCE_BYTES + 1))).toThrow('limit');

        for (let i = 0; i < MAX_PATCH_SCRIPTS; i++) {
            store.create(i === 0 ? 'Agent patch' : `Script ${i}`, 'patch()');
        }
        // Reclaims the oldest Agent patch when at capacity
        expect(() => store.create('Fresh', 'patch()')).not.toThrow();
        expect(store.list()).toHaveLength(MAX_PATCH_SCRIPTS);
        // Rejects when no Agent patch remains to reclaim
        expect(() => store.create('Overflow', 'patch()')).toThrow('Script limit');
    });

    it('highlights large scripts linearly with sticky regexes', () => {
        const source = 'patch().module("vco", "osc", { coarse: 0.5 }).connect("osc.sine", "out.L");\n'.repeat(1500);
        const start = performance.now();
        const html = highlightPatchScript(source);
        const elapsedMs = performance.now() - start;
        expect(html).toContain('<span class="syntax-number">0.5</span>');
        expect(html).toContain('<span class="syntax-method">module</span>');
        expect(elapsedMs).toBeLessThan(500);
    });

    it('rejects out-of-range placement rows before allocating RackState rows', () => {
        const fakeRegistry = { get: () => null };
        expect(() => compilePatchDescription({
            modules: [{ id: 'vco1', type: 'vco', placement: { row: 50000000 } }]
        }, { registry: fakeRegistry })).toThrow('within 32 rows');
    });
});
