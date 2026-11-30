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
