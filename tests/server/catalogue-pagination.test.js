// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { monotonicFactory } from 'ulid';
import { MemoryStore } from '../../server/storage/memory-store.js';
import { createPatchService } from '../../server/services/patch-service.js';
import { createHandler } from '../../server/handlers/dev-handler.js';
import { rackResponse, publicRead } from '../../web/src/lib/server/patches.js';

const DAY = 86400000;
const alice = { id: 'alice', name: 'Alice' }, bob = { id: 'bob', name: 'Bob' };
let store, service, clock, makeId, sequence;
beforeEach(() => {
    store = new MemoryStore(); clock = new Date('2026-11-14T12:00:00.000Z'); makeId = monotonicFactory(); sequence = 0;
    service = createPatchService({ store, now: () => clock });
});
async function patch(name, extra = {}) {
    const id = makeId(Date.parse('2024-01-01') + sequence++);
    const record = { id, name, ownerId: alice.id, authorName: alice.name, description: '', revision: 1, visibility: 'public',
        createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z', rootId: id, requestId: id,
        state: { modules: [] }, ...extra };
    await store.putPatch(record); return record;
}
async function votes(record, count, ageDays = 0) {
    for (let i = 0; i < count; i++) await store.setLike(record.id, `voter-${i}`, true, new Date(clock.getTime() - ageDays * DAY).toISOString());
}
const names = page => page.patches.map(p => p.name);

describe('public catalogue HTTP caching', () => {
    const origin = 'https://rack.example';
    const endpoint = '/api/public-patches?limit=2';
    const get = (path = endpoint, { tag, user, method = 'GET' } = {}) => new Request(origin + path, {
        method, headers: { ...(tag ? { 'if-none-match': tag } : {}), ...(user ? { cookie: user } : {}) }
    });
    let handler;
    beforeEach(() => {
        handler = createHandler({ service, store, baseUrl: origin, authenticate: async request =>
            ({ alice, bob })[request.headers.get('cookie')] || null });
    });
    it('revalidates a multi-page result without changing its live ranking window or missing new arrivals', async () => {
        await patch('One'); await patch('Two'); await patch('Three');
        const first = await handler(get());
        const tag = first.headers.get('etag');
        expect(tag).toMatch(/^W\//);
        expect(first.headers.get('cache-control')).toMatch(/private.*must-revalidate/);
        expect(first.headers.get('vary')).toContain('Cookie');
        const page = await first.json();
        clock = new Date(clock.getTime() + 2700);
        const fresh = await (await handler(get())).json();
        expect(fresh.nextCursor).not.toBe(page.nextCursor);
        const cached = await handler(get(endpoint, { tag }));
        expect(cached.status).toBe(304);
        expect(await cached.text()).toBe('');
        const head = await handler(get(endpoint, { method: 'HEAD' }));
        expect(head.headers.get('etag')).toBe(tag);
        expect(await head.text()).toBe('');
        expect(cached.headers.get('vercel-cdn-cache-control')).toBe('no-store');
        expect(cached.headers.get('cdn-cache-control')).toBe('no-store');
        expect(cached.headers.get('etag')).toBe(tag);
        // A new traversal beyond the short reuse window receives a new exact cursor.
        clock = new Date(clock.getTime() + 60_000);
        const later = await handler(get(endpoint, { tag }));
        expect(later.status).toBe(200);
        clock = new Date(clock.getTime() + 250);
        await patch('Just published', { createdAt: clock.toISOString() });
        const updated = await handler(get(endpoint, { tag: later.headers.get('etag') }));
        expect(updated.status).toBe(200);
        expect(names(await updated.json())).toEqual(['Just published', 'Three']);
        const nextEndpoint = endpoint + '&cursor=' + fresh.nextCursor;
        const nextPage = await handler(get(nextEndpoint));
        expect(names(await nextPage.json())).toEqual(['One']);
        clock = new Date(clock.getTime() + 60_000);
        expect((await handler(get(nextEndpoint, { tag: nextPage.headers.get('etag') }))).status).toBe(304);
    });
    it('rechecks visibility, profile, reactions and account projections before allowing a cached JSON body', async () => {
        const record = await patch('Public');
        const anonymous = await handler(get());
        const tag = anonymous.headers.get('etag');
        const owner = await handler(get(endpoint, { tag, user: 'alice' }));
        expect(owner.status).toBe(200);
        expect((await owner.json()).patches[0].canEdit).toBe(true);
        expect((await handler(get(endpoint, { tag: owner.headers.get('etag') }))).status).toBe(200);
        await service.like(bob, record.id, true);
        const liked = await handler(get(endpoint, { tag, user: 'bob' }));
        expect(liked.status).toBe(200);
        expect((await liked.json()).patches[0]).toMatchObject({ likedByMe: true, canEdit: false, likeCount: 1 });
        await service.updateProfile(alice, { name: 'Renamed' });
        expect((await (await handler(get(endpoint, { tag: liked.headers.get('etag'), user: 'bob' }))).json()).patches[0].authorName).toBe('Renamed');
        await service.setVisibility(alice, record.id, { expectedRevision: 1, visibility: 'private' });
        const revoked = await handler(get(endpoint, { tag: owner.headers.get('etag'), user: 'alice' }));
        expect(revoked.status).toBe(200);
        expect((await revoked.json()).patches).toEqual([]);
        expect((await handler(get('/api/patches', { user: 'alice' }))).headers.get('cache-control')).toContain('no-store');
        for (const path of ['/api/patches', '/api/public-patches?cursor=invalid']) {
            const response = await handler(get(path, { tag }));
            expect(response.status).toBe(path === '/api/patches' ? 401 : 400);
            expect(response.headers.get('cache-control')).toContain('no-store');
            expect(response.headers.has('etag')).toBe(false);
        }
    });
    it('caches anonymous list HTML with inert escaped data before startup and revalidates the full rendered page', async () => {
        const name = '</script><script>alert(1)</script>';
        await patch('Hidden', { visibility: 'private' });
        await patch('First'); await patch('Second'); await patch(name);
        const shell = '<html><head><meta charset="utf-8"><script type="module" async id="patchPreload" src="/js/start-1.js"></script><!-- rack-page-metadata --><title></title><!-- /rack-page-metadata --></head><body class="rack"><section id="patchLibrary" hidden></section></body></html>';
        async function html(path, tag, source = shell) {
            // This read has the same anonymous boundary as the actual Svelte endpoint.
            const page = await (await publicRead({ patchApi: handler, siteOrigin: origin }, endpoint)).json();
            return rackResponse(source, { head: '<title>Public patches</title>',
                body: `<a href="/patches?cursor=${page.nextCursor}" rel="next">Next</a>`,
                origin, view: 'public', status: 200 }, { request: get(path, { user: 'alice', tag }), page });
        }
        const response = await html('/patches');
        expect(response.headers.get('cache-control')).toBe('private, max-age=0, stale-while-revalidate=60');
        expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
        const body = await response.text();
        const data = /<script type="application\/json" id="publicCatalogueData">([^<]*)<\/script>/.exec(body);
        const page = JSON.parse(data[1]);
        expect(body.indexOf('id="publicCatalogueData"')).toBeLessThan(body.indexOf('id="patchPreload"'));
        expect(body).not.toContain(name);
        expect(names(page)).toEqual([name, 'Second']);
        expect(page.patches.every(record => !record.canEdit && !('state' in record) && !('ownerId' in record))).toBe(true);
        const tag = response.headers.get('etag');
        clock = new Date(clock.getTime() + 1000);
        expect((await html('/patches', tag)).status).toBe(304);
        expect((await html('/patches', tag, shell.replace('start-1', 'start-2'))).status).toBe(200);
        const filtered = await html('/patches?q=partial', tag);
        expect(filtered.status).toBe(200);
        expect(filtered.headers.get('cache-control')).toContain('must-revalidate');
        expect(filtered.headers.get('cache-control')).not.toContain('stale-while-revalidate');
        for (const [view, status] of [['public', 503], ['mine', 200]]) {
            const other = rackResponse(shell, { head: '', body: '', origin, view, status });
            expect(other.headers.get('cache-control')).toContain('no-store');
            expect(await other.text()).not.toContain('publicCatalogueData');
        }
    });
});

describe('catalogue ranking and keyset pages', () => {
    it('ranks by likes received in each rolling period, including likes on older patches', async () => {
        const timing = [['Day', 1, 0.5], ['Week', 2, 3], ['Month', 3, 15], ['Year', 4, 180], ['All time', 5, 500]];
        for (const [name, count, age] of timing) await votes(await patch(name), count, age);
        for (const [index, period] of ['day', 'week', 'month', 'year', 'all'].entries()) {
            const result = await service.list({ publicOnly: true, sort: 'popular', period });
            expect(result.patches[0]).toMatchObject({ name: timing[index][0], popularityCount: timing[index][1] });
        }
        const current = await patch('Boundary');
        await votes(current, 1, 1);
        expect((await service.list({ publicOnly: true, sort: 'popular', period: 'day' })).patches.find(p => p.id === current.id).popularityCount).toBe(1);
    });

    it('traverses tied popularity scores in both directions without duplicates or missing rows', async () => {
        const records = [];
        for (let i = 0; i < 5; i++) { const record = await patch(`Rack ${i}`); await votes(record, i < 2 ? 2 : 1); records.push(record); }
        const options = { publicOnly: true, sort: 'popular', period: 'all', limit: 2 };
        const first = await service.list(options);
        const second = await service.list({ ...options, before: first.nextCursor });
        const third = await service.list({ ...options, before: second.nextCursor });
        expect(names(first)).toEqual(['Rack 1', 'Rack 0']);
        expect(names(second)).toEqual(['Rack 4', 'Rack 3']);
        expect(names(third)).toEqual(['Rack 2']);
        expect(new Set([...first.patches, ...second.patches, ...third.patches].map(p => p.id)).size).toBe(5);
        expect(first.previousCursor).toBeNull(); expect(third.nextCursor).toBeNull();
        const previous = await service.list({ ...options, before: third.previousCursor });
        expect(names(previous)).toEqual(names(second));
        const beginning = await service.list({ ...options, before: previous.previousCursor });
        expect(names(beginning)).toEqual(names(first)); expect(beginning.previousCursor).toBeNull();
    });

    it('freezes the ranking window and excludes newly created patches and votes on subsequent pages', async () => {
        const old = await patch('Old'), middle = await patch('Middle'), newest = await patch('Newest');
        await votes(old, 1, 0.99); await votes(middle, 2, 0.99); await votes(newest, 3, 0.99);
        const options = { publicOnly: true, sort: 'popular', period: 'day', limit: 1 };
        const first = await service.list(options);
        clock = new Date(clock.getTime() + DAY);
        await store.setLike(old.id, 'late-voter', true, clock.toISOString());
        await votes(await patch('New arrival', { createdAt: clock.toISOString() }), 20);
        const second = await service.list({ ...options, before: first.nextCursor });
        const third = await service.list({ ...options, before: second.nextCursor });
        expect(names(first)).toEqual(['Newest']); expect(names(second)).toEqual(['Middle']); expect(names(third)).toEqual(['Old']);
        expect(third.patches[0].popularityCount).toBe(1); expect(third.patches[0].likeCount).toBe(2);
    });

    it('does not refresh a vote timestamp when the same user retries Like', async () => {
        const record = await patch('Retry');
        await service.like(bob, record.id, true);
        clock = new Date(clock.getTime() + 2 * DAY);
        await service.like(bob, record.id, true);
        expect((await service.list({ publicOnly: true, sort: 'popular', period: 'day' })).patches[0]).toMatchObject({ popularityCount: 0, likeCount: 1 });
        await service.like(bob, record.id, false); await service.like(bob, record.id, true);
        expect((await service.list({ publicOnly: true, sort: 'popular', period: 'day' })).patches[0].popularityCount).toBe(1);
    });

    it('filters before ranking and pagination, and excludes private patches even when highly rated', async () => {
        const hidden = await patch('Needle hidden', { visibility: 'private' }); await votes(hidden, 20);
        const unrelated = await patch('Unrelated'); await votes(unrelated, 10);
        for (let i = 0; i < 3; i++) await patch(`Needle ${i}`);
        const options = { publicOnly: true, sort: 'popular', period: 'week', query: 'needle', limit: 2 };
        const first = await service.list(options), second = await service.list({ ...options, before: first.nextCursor });
        expect(names(first)).toEqual(['Needle 2', 'Needle 1']); expect(names(second)).toEqual(['Needle 0']);
        expect((await service.list({ publicOnly: true, query: '%' })).patches).toEqual([]);
        expect(first.patches[0]).not.toHaveProperty('ownerId'); expect(first.patches[0]).not.toHaveProperty('state');
    });

    it('pages newest account search results without leaking other owners or accepting another account cursor', async () => {
        for (let i = 0; i < 3; i++) await patch(`Find ${i}`, { visibility: 'private' });
        await patch('Find Bob', { ownerId: bob.id }); await patch('Ignore');
        const options = { user: alice, query: 'find', limit: 2 };
        const first = await service.list(options), second = await service.list({ ...options, before: first.nextCursor });
        expect(names(first)).toEqual(['Find 2', 'Find 1']); expect(names(second)).toEqual(['Find 0']);
        expect(names(await service.list({ ...options, before: second.previousCursor }))).toEqual(names(first));
        await expect(service.list({ ...options, user: bob, before: first.nextCursor })).rejects.toMatchObject({ status: 400, code: 'invalid_cursor' });
    });

    it('validates cursor shape and rejects cursors used with changed filters or page size', async () => {
        await patch('One'); await patch('Two');
        const options = { publicOnly: true, sort: 'popular', period: 'week', limit: 1 };
        const first = await service.list(options);
        for (const changes of [{ sort: 'newest', period: 'all' }, { period: 'day' }, { query: 'One' }, { limit: 2 }]) {
            await expect(service.list({ ...options, ...changes, before: first.nextCursor })).rejects.toMatchObject({ status: 400, code: 'invalid_cursor' });
        }
        for (const before of ['garbage', 'a'.repeat(1025), '%', Buffer.from('null').toString('base64url')]) {
            await expect(service.list({ ...options, before })).rejects.toMatchObject({ status: 400, code: 'invalid_cursor' });
        }
        const value = JSON.parse(Buffer.from(first.nextCursor, 'base64url'));
        for (const changes of [{ score: -1 }, { score: 2147483648 }, { score: Number.MAX_SAFE_INTEGER }, { id: 'bad' }, { direction: 'offset' },
            { asOf: '2030-01-01T00:00:00.000Z' }, { asOf: '0000-01-01T00:00:00.000Z' }, { asOf: '-271821-04-20T00:00:00.000Z' }]) {
            const before = Buffer.from(JSON.stringify({ ...value, ...changes })).toString('base64url');
            await expect(service.list({ ...options, before })).rejects.toMatchObject({ status: 400, code: 'invalid_cursor' });
        }
        await expect(service.list({ ...options, sort: 'unknown' })).rejects.toMatchObject({ status: 400 });
        await expect(service.list({ ...options, period: 'unknown' })).rejects.toMatchObject({ status: 400 });
    });

    it('passes URL search, ranking, period and cursors through both catalogue API routes', async () => {
        const one = await patch('Chosen one'), two = await patch('Chosen two'); await patch('Ignored');
        await votes(one, 2); await votes(two, 1);
        const handler = createHandler({ service, store, baseUrl: 'https://rack.example', authenticate: async () => alice });
        const get = async query => { const response = await handler(new Request(`https://rack.example${query}`)); expect(response.status).toBe(200); return response.json(); };
        const first = await get('/api/public-patches?q=Chosen&sort=popular&period=day&limit=1');
        expect(names(first)).toEqual(['Chosen one']);
        expect(names(await get(`/api/public-patches?q=Chosen&sort=popular&period=day&limit=1&cursor=${first.nextCursor}`))).toEqual(['Chosen two']);
        expect(names(await get('/api/patches?q=Chosen&limit=1'))).toEqual(['Chosen two']);
    });
});
