import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudClient } from '../../src/js/patches/cloud-client.js';

const response = (status, data = { patches: [], nextCursor: null }) => ({ status, ok: status < 400, json: async () => data });
afterEach(() => { vi.useRealTimers(); });

describe('saved URL startup reads', () => {
    const id = '01K00000000000000000000000';
    it('hands the single credentialed full-state request to its first consumer only', async () => {
        const record = { id, visibility: 'private', canEdit: true, state: { modules: [] } };
        const fetch = vi.fn(async () => response(200, record));
        const cloud = new CloudClient({ fetch });
        cloud.preloadPatch(new URL('/patches/' + id, 'https://rack.example'));
        cloud.preloadPatch(new URL('/#saved=' + id, 'https://rack.example'));
        expect(fetch).toHaveBeenCalledOnce();
        expect(fetch.mock.calls[0]).toEqual(['/api/patches/' + id, expect.objectContaining({ credentials: 'same-origin', cache: 'no-store' })]);
        await expect(cloud.get(id)).resolves.toEqual(record);
        expect(fetch).toHaveBeenCalledOnce();
        await cloud.get(id);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('ignores unrelated routes and drops the saved response on account invalidation', async () => {
        const fetch = vi.fn().mockResolvedValueOnce(response(200, { visibility: 'private' })).mockResolvedValueOnce(response(404));
        const cloud = new CloudClient({ fetch });
        for (const path of ['/', '/patches', '/patches/modules', '/patches/invalid', '/patches/' + id + '?view=details', '/patches/' + id + '#saved=' + id]) {
            cloud.preloadPatch(new URL(path, 'https://rack.example'));
        }
        expect(fetch).not.toHaveBeenCalled();
        cloud.preloadPatch(new URL('/patches/' + id, 'https://rack.example'));
        await vi.waitFor(() => expect(cloud.pending.size).toBe(0));
        cloud.cancel();
        await expect(cloud.get(id)).rejects.toMatchObject({ status: 404 });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});

describe('catalogue patch preloads', () => {
    const id = '01K00000000000000000000000';
    it('promotes an in-flight read and protects it when the gallery closes', async () => {
        const record = { id, revision: 3, canEdit: true, visibility: 'private' };
        let finish;
        const fetch = vi.fn(() => new Promise(resolve => { finish = () => resolve(response(200, record)); }));
        const cloud = new CloudClient({ fetch });
        cloud.preloadPatchId(id, 3);
        cloud.preloadPatchId(id, 3);
        const a = cloud.get(id, 3), b = cloud.get(id);
        cloud.discardPreloadedPatch();
        expect(fetch).toHaveBeenCalledOnce();
        expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store', priority: 'low' });
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
        finish();
        expect(await a).toEqual(record); expect(await b).toEqual(record);
    });
    it.each(['expired', 'revision', 'account', 'visibility', 'list'])('drops a speculative state after %s changes', async kind => {
        vi.useFakeTimers();
        const fetch = vi.fn(async () => response(200, { revision: 1 }));
        const cloud = new CloudClient({ fetch });
        cloud.preloadPatchId(id, 1);
        await vi.advanceTimersByTimeAsync(0);
        if (kind === 'expired') await vi.advanceTimersByTimeAsync(15001);
        if (kind === 'account') cloud.cancel();
        if (kind === 'visibility') await cloud.visibility(id, { visibility: 'private' });
        if (kind === 'list') cloud.reconcilePatchList([]);
        fetch.mockResolvedValue(response(404));
        await expect(cloud.get(id, kind === 'revision' ? 2 : 1)).rejects.toMatchObject({ status: 404 });
        expect(fetch.mock.calls.filter(([, options]) => options.method === 'GET')).toHaveLength(2);
    });
    it('advances focused cards ahead of the row queue; opening bypasses two busy background slots', async () => {
        const finish = new Map();
        const fetch = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
            finish.set(url, () => resolve(response(200, { id: url.split('/').pop() })));
            signal.addEventListener('abort', () => reject(signal.reason));
        }));
        const cloud = new CloudClient({ fetch });
        cloud.preloadPatchId('../me');
        const ids = Array.from({ length: 8 }, (_, i) => id.slice(0, -1) + i);
        const api = n => '/api/patches/' + ids[n];
        for (const n of [0, 1, 2, 3, 4, 5, 6]) cloud.preloadPatchId(ids[n], 1);
        expect(fetch.mock.calls.map(([url]) => url)).toEqual([api(0), api(1)]);
        cloud.preloadPatchId(ids[6], 1, 'intent');
        finish.get(api(0))();
        await vi.waitFor(() => expect(fetch.mock.calls.map(([url]) => url)).toEqual([api(0), api(1), api(6)]));
        const opening = cloud.get(ids[4], 1);
        expect(fetch.mock.calls[3]).toEqual([api(4), expect.objectContaining({ priority: 'high' })]);
        cloud.discardPreloadedPatch();
        expect(fetch.mock.calls.map(([, { signal }]) => signal.aborted)).toEqual([false, true, true, false]);
        finish.get(api(4))();
        await expect(opening).resolves.toEqual({ id: ids[4] });
        expect(fetch).toHaveBeenCalledTimes(4);
    });
    it('retains at most a catalogue page and cancels queued work before a later account can run it', async () => {
        const fetch = vi.fn((url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
        const cloud = new CloudClient({ fetch });
        for (let i = 0; i < 32; i++) cloud.preloadPatchId(id.slice(0, -2) + String(i).padStart(2, '0'));
        expect(cloud.patchPreloads.size).toBe(24);
        cloud.cancel();
        await vi.waitFor(() => expect(cloud.pending.size).toBe(0));
        expect(cloud.patchPreloads.size).toBe(0);
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('retries a failed background read only when the user opens its rack', async () => {
        const fetch = vi.fn().mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200, { id }));
        const cloud = new CloudClient({ fetch });
        cloud.preloadPatchId(id, 1);
        await vi.waitFor(() => expect(cloud.pending.size).toBe(0));
        expect(fetch).toHaveBeenCalledOnce();
        await expect(cloud.get(id)).resolves.toEqual({ id });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
});

describe('safe cloud read retries', () => {
    it('retries transient reads sequentially with the exact filters and cursor', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockResolvedValueOnce(response(503, { error: { code: 'service_unavailable' } }))
            .mockResolvedValueOnce(response(200, { patches: [{ name: 'Loaded' }], nextCursor: 'next' }));
        const client = new CloudClient({ fetch });
        const result = client.list({ publicOnly: true, query: 'kick & snare', sort: 'popular', period: 'week', cursor: 'opaque+/=' });
        await vi.advanceTimersByTimeAsync(499); expect(fetch).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1); expect(fetch).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1500);
        await expect(result).resolves.toMatchObject({ patches: [{ name: 'Loaded' }], nextCursor: 'next' });
        expect(fetch).toHaveBeenCalledTimes(3);
        expect(new Set(fetch.mock.calls.map(([url]) => url)).size).toBe(1);
        expect(Object.fromEntries(new URL(fetch.mock.calls[0][0], 'https://rack.example').searchParams))
            .toEqual({ q: 'kick & snare', sort: 'popular', period: 'week', cursor: 'opaque+/=' });
        expect(client.pending.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
    });
    it('recovers configuration from a non-JSON gateway error before treating cloud access as unavailable', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn().mockResolvedValueOnce({ status: 502, ok: false, json: async () => { throw new SyntaxError('Gateway HTML'); } })
            .mockResolvedValueOnce(response(200, { enabled: true }));
        const result = new CloudClient({ fetch }).configuration();
        await vi.advanceTimersByTimeAsync(500);
        await expect(result).resolves.toEqual({ enabled: true }); expect(fetch).toHaveBeenCalledTimes(2);
    });
    it.each([400, 401, 403, 404, 429])('does not retry permanent or rate-limited HTTP %i responses', async status => {
        const fetch = vi.fn(async () => response(status, { error: { code: 'invalid_request' } }));
        await expect(new CloudClient({ fetch }).list()).rejects.toMatchObject({ status, code: 'invalid_request' });
        expect(fetch).toHaveBeenCalledOnce();
    });
    it('stops after three failed attempts instead of loading forever', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn(async () => response(503, { error: { code: 'service_unavailable' } }));
        const client = new CloudClient({ fetch });
        const failed = expect(client.list()).rejects.toMatchObject({ status: 503 });
        await vi.runAllTimersAsync(); await failed;
        expect(fetch).toHaveBeenCalledTimes(3); expect(client.pending.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
    });
    it('times out a stalled read before retrying it', async () => {
        vi.useFakeTimers(); let firstSignal;
        const fetch = vi.fn().mockImplementationOnce((url, { signal }) => new Promise((resolve, reject) => {
            firstSignal = signal; signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        })).mockResolvedValueOnce(response(200));
        const result = new CloudClient({ fetch }).list();
        await vi.advanceTimersByTimeAsync(15000); expect(firstSignal.aborted).toBe(true); expect(fetch).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(500);
        await expect(result).resolves.toMatchObject({ patches: [] }); expect(fetch).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(0);
    });
    it.each(['signal', 'client'])('cancels retry backoff through %s without sending another request', async kind => {
        vi.useFakeTimers();
        const fetch = vi.fn(async () => response(503)); const client = new CloudClient({ fetch }); const controller = new AbortController();
        const failed = expect(client.list({}, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(0);
        if (kind === 'signal') controller.abort(); else client.cancel();
        await failed; await vi.runAllTimersAsync();
        expect(fetch).toHaveBeenCalledOnce(); expect(client.pending.size).toBe(0); expect(vi.getTimerCount()).toBe(0);
    });
    it('cancels an active fetch without retrying or retaining its timeout', async () => {
        vi.useFakeTimers(); let activeSignal;
        const fetch = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
            activeSignal = signal; signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        }));
        const client = new CloudClient({ fetch }); const failed = expect(client.list()).rejects.toMatchObject({ name: 'AbortError' });
        client.cancel(); await failed; await vi.runAllTimersAsync();
        expect(activeSignal.aborted).toBe(true); expect(fetch).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
    });
    it('does not fetch an already-cancelled read', async () => {
        const fetch = vi.fn(); const controller = new AbortController(); controller.abort();
        await expect(new CloudClient({ fetch }).list({}, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetch).not.toHaveBeenCalled();
    });
    it('never retries a failed mutation', async () => {
        const fetch = vi.fn(async () => response(503));
        await expect(new CloudClient({ fetch }).create({ name: 'One patch' })).rejects.toMatchObject({ status: 503 });
        expect(fetch).toHaveBeenCalledOnce();
    });
});

describe('confirmed patch writes', () => {
    const id = '01K00000000000000000000000';
    const forkId = '01K00000000000000000000001';
    const record = (revision, fields = {}) => ({
        id, revision, name: 'Saved ' + revision, visibility: 'public', canEdit: true, likedByMe: true,
        state: { version: 3, modules: [{ id: 'voice', type: 'vco' }], params: { voice: { coarse: revision } } },
        stateHash: 'private-state-hash', ...fields
    });
    function watchChanges() {
        const events = [];
        const controller = new AbortController();
        document.addEventListener('public-catalogue-changed', e => events.push(e.detail), { signal: controller.signal });
        return { events, stop: () => controller.abort() };
    }

    it('serves independent canonical copies across navigation and stale row preloads', async () => {
        const saved = record(2);
        const fetch = vi.fn(async () => response(201, saved));
        const cloud = new CloudClient({ fetch });
        const watcher = watchChanges();
        try {
            const result = await cloud.create({ name: 'client input', visibility: 'public' });
            result.state.params.voice.coarse = 12;
            cloud.discardPreloadedPatch();
            cloud.reconcilePatchList([{ id, revision: 1 }]);
            cloud.preloadPatchId(id, 1);
            const first = await cloud.get(id, 1);
            expect(first.state.params.voice.coarse).toBe(2);
            first.state.modules.length = 0;
            const next = await cloud.get(id, 2);
            expect(next.state.modules).toHaveLength(1);
            expect(fetch).toHaveBeenCalledOnce();
            expect(watcher.events).toHaveLength(1);
            expect(watcher.events[0]).toMatchObject({ type: 'upsert', record: { id, revision: 2, canEdit: false, likedByMe: false } });
            expect(watcher.events[0].record).not.toHaveProperty('state');
            expect(watcher.events[0].record).not.toHaveProperty('stateHash');
        } finally { watcher.stop(); cloud.cancel(); }
    });

    it('completes an older opening immediately from the write and ignores its delayed network response', async () => {
        const stalled = Promise.withResolvers();
        const fetch = vi.fn().mockReturnValueOnce(stalled.promise).mockResolvedValueOnce(response(200, record(2)));
        const cloud = new CloudClient({ fetch });
        cloud.preloadPatchId(id, 1);
        const opening = cloud.get(id, 1);
        await cloud.update(id, { expectedRevision: 1 });
        await expect(opening).resolves.toEqual(record(2));
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        stalled.resolve(response(200, record(1)));
        await vi.waitFor(() => expect(cloud.pending.size).toBe(0));
        await expect(cloud.get(id)).resolves.toEqual(record(2));
        expect(fetch).toHaveBeenCalledTimes(2);
        cloud.cancel();
    });

    it('keeps later confirmed revisions and suppresses out-of-order public change events', async () => {
        const earlier = Promise.withResolvers();
        const removed = Promise.withResolvers();
        const fetch = vi.fn().mockReturnValueOnce(earlier.promise).mockResolvedValueOnce(response(200, record(3)))
            .mockReturnValueOnce(removed.promise).mockResolvedValueOnce(response(200, { deleted: true }))
            .mockResolvedValueOnce(response(404, { error: { code: 'not_found' } }));
        const cloud = new CloudClient({ fetch });
        const watcher = watchChanges();
        try {
            const saving = cloud.update(id, { expectedRevision: 1 });
            await cloud.visibility(id, { expectedRevision: 2, visibility: 'public' });
            earlier.resolve(response(200, record(2)));
            await expect(saving).resolves.toEqual(record(3));
            expect(watcher.events.map(e => e.record?.revision)).toEqual([3]);
            const late = cloud.update(id, { expectedRevision: 3 });
            await cloud.remove(id, 4);
            removed.resolve(response(200, record(4)));
            await expect(late).rejects.toMatchObject({ status: 409 });
            await expect(cloud.get(id)).rejects.toMatchObject({ status: 404 });
            expect(watcher.events.slice(1)).toEqual([{ type: 'remove', id, revision: 5 }]);
        } finally { watcher.stop(); cloud.cancel(); }
    });

    it('caches a private fork under its new identity and emits only a removal for unpublish', async () => {
        const fork = record(1, { id: forkId, visibility: 'private' });
        const hidden = record(4, { visibility: 'private' });
        const fetch = vi.fn().mockResolvedValueOnce(response(201, fork)).mockResolvedValueOnce(response(200, hidden));
        const cloud = new CloudClient({ fetch });
        const watcher = watchChanges();
        try {
            await cloud.copy(id, { expectedRevision: 3 });
            await expect(cloud.get(forkId)).resolves.toEqual(fork);
            expect(watcher.events).toEqual([]);
            await cloud.visibility(id, { expectedRevision: 3, visibility: 'private' });
            await expect(cloud.get(id)).resolves.toEqual(hidden);
            expect(watcher.events).toEqual([{ type: 'remove', id, revision: 4 }]);
            expect(fetch).toHaveBeenCalledTimes(2);
        } finally { watcher.stop(); cloud.cancel(); }
    });

    it('updates both preview variants at the saved revision without another rack GET', async () => {
        const images = { thumbnail: '/patches/' + id + '/images/art/thumbnail', dark: { thumbnail: '/patches/' + id + '/images/art/dark-thumbnail' } };
        const fetch = vi.fn().mockResolvedValueOnce(response(200, record(3, { needsPreviewCheck: true })))
            .mockResolvedValueOnce(response(200, { revision: 3, previewId: 'art', images }))
            .mockResolvedValueOnce(response(200, { revision: 2, previewId: 'old', images: {} }))
            .mockResolvedValueOnce(response(200, { revision: 4, previewId: 'current', images: {} }))
            .mockResolvedValueOnce(response(200, record(4)));
        const cloud = new CloudClient({ fetch });
        const watcher = watchChanges();
        try {
            await cloud.update(id, { expectedRevision: 2 });
            const repair = await cloud.ensurePreviews(id);
            repair.images.dark.thumbnail = '/mutated';
            await cloud.ensurePreviews(id);
            const saved = await cloud.get(id);
            expect(saved).toMatchObject({ previewId: 'art', revision: 3, state: record(3).state });
            expect(saved.needsPreviewCheck).toBeUndefined();
            expect(saved.images.dark.thumbnail).toContain('/art/dark-thumbnail');
            expect(watcher.events.map(event => event.record?.previewId)).toEqual([undefined, 'art']);
            expect(watcher.events[1].record.images.dark.thumbnail).toBe(saved.images.dark.thumbnail);
            expect(fetch).toHaveBeenCalledTimes(3);
            await cloud.ensurePreviews(id);
            await expect(cloud.get(id)).resolves.toEqual(record(4));
            expect(fetch.mock.calls.at(-1)[1].method).toBe('GET');
        } finally { watcher.stop(); cloud.cancel(); }
    });

    it('adopts a newer explicit revision while an older foreground GET is pending', async () => {
        const stalled = Promise.withResolvers();
        const fetch = vi.fn().mockReturnValueOnce(stalled.promise).mockResolvedValueOnce(response(200, record(4)));
        const cloud = new CloudClient({ fetch });
        const old = cloud.get(id, 3);
        const fresh = cloud.get(id, 4);
        await expect(fresh).resolves.toEqual(record(4));
        await expect(old).resolves.toEqual(record(4));
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
        stalled.resolve(response(200, record(3)));
        await vi.waitFor(() => expect(cloud.pending.size).toBe(0));
        cloud.cancel();
    });

    it('does not undo newer thumbnail metadata when duplicate save confirmations arrive out of order', async () => {
        const delayed = Promise.withResolvers();
        const images = { thumbnail: '/patches/' + id + '/images/fixed/thumbnail' };
        const fetch = vi.fn().mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(response(201, record(1)))
            .mockResolvedValueOnce(response(200, { revision: 1, previewId: 'fixed', images }));
        const cloud = new CloudClient({ fetch });
        const watcher = watchChanges();
        try {
            const duplicate = cloud.create({ requestId: 'same' });
            await cloud.create({ requestId: 'same' });
            await cloud.ensurePreviews(id);
            delayed.resolve(response(201, record(1)));
            expect((await duplicate).previewId).toBe('fixed');
            expect((await cloud.get(id)).images).toEqual(images);
            expect(watcher.events.map(event => event.record?.previewId)).toEqual([undefined, 'fixed']);
        } finally { watcher.stop(); cloud.cancel(); }
    });

    it('keeps at most one page of confirmed racks and releases them all at cancellation', async () => {
        vi.useFakeTimers();
        const fetch = vi.fn(async () => response(201, record(1, { id: id.slice(0, -2) + String(fetch.mock.calls.length).padStart(2, '0'), visibility: 'private' })));
        const cloud = new CloudClient({ fetch });
        for (let i = 0; i < 25; i++) await cloud.create({});
        expect(cloud.patchPreloads.size).toBe(24);
        expect(vi.getTimerCount()).toBe(24);
        cloud.cancel();
        expect(vi.getTimerCount()).toBe(0);
        expect(cloud.patchPreloads.size).toBe(0);
    });

    it.each(['expiry', 'newer revision', 'account', 'profile', 'conflict'])('reloads after %s invalidates the saved projection', async reason => {
        vi.useFakeTimers();
        const fetch = vi.fn().mockResolvedValueOnce(response(201, record(1, { visibility: 'private' })));
        const cloud = new CloudClient({ fetch });
        await cloud.create({});
        if (reason === 'expiry') await vi.advanceTimersByTimeAsync(15001);
        if (reason === 'newer revision') cloud.reconcilePatchList([{ id, revision: 2 }]);
        if (reason === 'account') cloud.cancel();
        if (reason === 'profile') {
            fetch.mockResolvedValueOnce(response(200, { user: { name: 'New name' } }));
            await cloud.updateProfile('New name');
        }
        if (reason === 'conflict') {
            fetch.mockResolvedValueOnce(response(409, { error: { code: 'revision_conflict' } }));
            await expect(cloud.update(id, { expectedRevision: 1 })).rejects.toMatchObject({ status: 409 });
        }
        fetch.mockResolvedValueOnce(response(404, { error: { code: 'not_found' } }));
        await expect(cloud.get(id)).rejects.toMatchObject({ status: 404 });
        expect(vi.getTimerCount()).toBe(0);
    });

    it('cannot populate a new account from an ignored cancellation or rejected save', async () => {
        const delayed = Promise.withResolvers();
        const fetch = vi.fn().mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(response(403))
            .mockResolvedValueOnce(response(404));
        const cloud = new CloudClient({ fetch });
        const watcher = watchChanges();
        try {
            const cancelled = cloud.create({ visibility: 'public' });
            cloud.cancel(); delayed.resolve(response(201, record(1)));
            await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
            await expect(cloud.update(id, { expectedRevision: 1 })).rejects.toMatchObject({ status: 403 });
            expect(watcher.events).toEqual([]);
            await expect(cloud.get(id)).rejects.toMatchObject({ status: 404 });
        } finally { watcher.stop(); cloud.cancel(); }
    });
});
