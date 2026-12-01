// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { ulid, isValid } from 'ulid';
import { MemoryStore } from '../../server/storage/memory-store.js';
import { MemoryImageStore } from '../../server/storage/local-image-store.js';
import { createPatchService } from '../../server/services/patch-service.js';
import { createHandler } from '../../server/handlers/dev-handler.js';
import { createMetadataRegistry, hash, validateState, LIMITS } from '../../server/services/validation.js';
import { readConfig, readImageConfig } from '../../server/runtime/config.js';
import { patchHtml, patchHead } from '../../server/rendering/html.js';
import { rackShell } from '../../server/rendering/rack-page.js';
import { rackResponse, patchResponse } from '../../web/src/lib/server/patches.js';
import { forwardedRequest } from '../../server/middleware/index.js';
import apiPatches from '../../api/patches/index.js';

const alice = { id: 'auth-alice', name: 'Alice' };
const bob = { id: 'auth-bob', name: 'Bob' };
const charlie = { id: 'auth-charlie', name: 'Charlie' };
const state = () => ({ version: 3, plugins: { core: 1 }, modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }], params: { osc: { coarse: 0.35, fine: 0 } }, cables: [], midiMappings: {} });
const draft = overrides => ({ requestId: ulid(), name: 'A patch', state: state(), ...overrides });
let store, images, service, handler, clock, png;
beforeEach(async () => {
    store = new MemoryStore(); images = new MemoryImageStore(); clock = new Date('2026-11-13T12:00:00Z');
    service = createPatchService({ store, imageStore: images, now: () => clock });
    handler = createHandler({ store, imageStore: images, service, baseUrl: 'https://rack.example', authenticate: async req => ({ alice, bob, charlie })[req.headers.get('x-test-user')] || null });
    png = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#f0eee2' } })
        .composite([{ input: { create: { width: 80, height: 50, channels: 3, background: '#252621' } } }]).png().toBuffer();
});
async function preview(user = alice, patchState = state()) { return service.uploadPreview(user, { state: patchState }, png); }
async function published() { const image = await preview(); return service.create(alice, draft({ visibility: 'public', previewId: image.id })); }
async function request(path, { user, method = 'GET', body, origin = 'https://rack.example', headers = {} } = {}) {
    return handler(new Request(`https://rack.example${path}`, { method, headers: { ...(user ? { 'x-test-user': user } : {}),
        ...(method !== 'GET' ? { origin, 'content-type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }));
}

describe('automatic catalogue previews', () => {
    function withRenderer(renderPreviews) {
        return createPatchService({ store, imageStore: images, now: () => clock, renderPreviews });
    }

    it('recognizes a flat legacy dark thumbnail, repairs its palette and keeps the valid light image', async () => {
        const blank = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#171813' } }).png().toBuffer();
        const pair = await service.uploadPreview(alice, { state: state() }, png, blank);
        const patch = await service.create(alice, draft({ visibility: 'public', previewId: pair.id }));
        const before = await store.getPreview(pair.id);
        const light = await service.image(null, patch.id, pair.id, 'thumbnail', { includeAccess: true });
        const oldDark = await service.image(null, patch.id, pair.id, 'dark-thumbnail', { includeAccess: true });
        const render = vi.fn(async () => ({ dark: blank }));
        const gallery = withRenderer(render);
        expect((await gallery.list({ publicOnly: true })).patches[0].needsPreviewCheck).toBe(true);
        await expect(gallery.ensurePreviews(null, patch.id)).rejects.toMatchObject({ code: 'blank_preview' });
        expect((await store.getPreview(pair.id)).variants).toEqual(before.variants);
        clock = new Date(clock.getTime() + 31000);
        render.mockResolvedValue({ dark: png });
        const ready = await gallery.ensurePreviews(null, patch.id);
        expect(render).toHaveBeenLastCalledWith(patch.state, ['dark']);
        expect(ready.images.thumbnail).toBe(patch.images.thumbnail);
        expect(ready.images.dark.thumbnail).not.toBe(patch.images.dark.thumbnail);
        expect((await service.image(null, patch.id, pair.id, 'thumbnail', { includeAccess: true })).etag).toBe(light.etag);
        expect((await service.image(null, patch.id, pair.id, 'dark-thumbnail', { includeAccess: true })).etag).not.toBe(oldDark.etag);
        const checked = (await gallery.list({ publicOnly: true })).patches[0];
        expect(checked).not.toHaveProperty('needsPreviewCheck');
        expect(checked.updatedAt).toBe(patch.updatedAt);
        expect(checked.revision).toBe(patch.revision);
        const saved = await store.getPreview(pair.id);
        expect(saved.bytes).toBe(Object.values(saved.variants).reduce((n, v) => n + v.bytes, 0));
        expect(await store.garbageCount()).toBe(3);
        expect(await gallery.ensurePreviews(null, patch.id)).toEqual(ready);
        expect(render).toHaveBeenCalledTimes(2);
    });

    it('adds only missing variants, preserves existing bytes and skips rendering a completed pair', async () => {
        const patch = await published();
        const original = await store.getPreview(patch.previewId);
        const writes = vi.spyOn(images, 'put');
        const render = vi.fn(async () => ({ dark: png }));
        const gallery = withRenderer(render);
        const result = await gallery.ensurePreviews(null, patch.id);
        expect(render).toHaveBeenCalledExactlyOnceWith(patch.state, ['dark']);
        expect(writes).toHaveBeenCalledTimes(3);
        expect(result.images.thumbnail).toBe(patch.images.thumbnail);
        const next = await service.get(patch.id, null);
        expect(next).toEqual({ ...patch, canEdit: false, images: result.images });
        const stored = await store.getPreview(patch.previewId);
        expect(stored.variants).toMatchObject(original.variants);
        expect(stored.bytes).toBe(Object.values(stored.variants).reduce((sum, variant) => sum + variant.bytes, 0));
        expect(await gallery.ensurePreviews(bob, patch.id)).toEqual(result);
        expect(render).toHaveBeenCalledTimes(1);
    });

    it('fills an imageless private copy for its owner without satisfying its publication gate', async () => {
        const copy = await service.create(alice, draft({ copy: true }));
        const render = vi.fn(async () => ({ light: png, dark: png }));
        const gallery = withRenderer(render);
        for (const viewer of [null, bob]) await expect(gallery.ensurePreviews(viewer, copy.id)).rejects.toMatchObject({ status: 404 });
        expect(render).not.toHaveBeenCalled();
        const ready = await gallery.ensurePreviews(alice, copy.id);
        expect(render).toHaveBeenCalledExactlyOnceWith(copy.state, ['light', 'dark']);
        expect(await service.get(copy.id, alice)).toEqual({ ...copy, previewId: ready.previewId, images: ready.images });
        await expect(service.setVisibility(alice, copy.id, { expectedRevision: copy.revision, visibility: 'public' })).rejects.toMatchObject({ code: 'copy_needs_save' });
    });

    it('shares an in-flight render and discards results if the saved patch changes', async () => {
        const patch = await published();
        const started = Promise.withResolvers(), finish = Promise.withResolvers();
        const gallery = withRenderer(async () => { started.resolve(); await finish.promise; return { dark: png }; });
        const generating = gallery.ensurePreviews(null, patch.id);
        await started.promise;
        expect(await gallery.ensurePreviews(bob, patch.id)).toEqual({ pending: true });
        const replacement = await preview();
        await service.update(alice, patch.id, { expectedRevision: 1, state: state(), previewId: replacement.id });
        finish.resolve();
        await expect(generating).rejects.toMatchObject({ code: 'preview_mismatch' });
        expect((await service.get(patch.id, alice)).previewId).toBe(replacement.id);
        expect(images.objects.size).toBe(6);
    });

    it('retries a failed render after its cooldown without losing the light image', async () => {
        const patch = await published();
        const render = vi.fn().mockRejectedValueOnce(new Error('renderer unavailable')).mockResolvedValue({ dark: png });
        const gallery = withRenderer(render);
        await expect(gallery.ensurePreviews(null, patch.id)).rejects.toThrow('renderer unavailable');
        expect((await service.get(patch.id, alice)).images).toEqual(patch.images);
        expect(await gallery.ensurePreviews(alice, patch.id)).toEqual({ pending: true });
        clock = new Date(clock.getTime() + 31000);
        expect((await gallery.ensurePreviews(null, patch.id)).images.dark.full).toBeTruthy();
        expect(render).toHaveBeenCalledTimes(2);
    });
});

describe('cloud identity, access and revisions', () => {
    it('accepts learned switch ranges and rejects off-grid values on new saves', () => {
        const patch = state();
        patch.modules[0].type = 'arp';
        patch.params.osc = { chord: 4, octaves: 2 };
        patch.midiMappings['0:74'] = { moduleId: 'osc', paramId: 'octaves', min: 1, max: 2 };
        expect(validateState(patch).state).toEqual(patch);
        patch.params.osc.chord = 4.25;
        expect(() => validateState(patch)).toThrow(/control settings/);
    });
    it('creates private ULID records and projects no auth identity publicly', async () => {
        const patch = await service.create(alice, draft());
        expect(isValid(patch.id)).toBe(true); expect(patch.visibility).toBe('private'); expect(patch.state).toEqual(state());
        expect(patch).not.toHaveProperty('ownerId'); expect(patch.provenance).not.toHaveProperty('originalCreatorId');
        await expect(service.get(patch.id, bob)).rejects.toMatchObject({ status: 404 });
        await expect(service.get(patch.id, null)).rejects.toMatchObject({ status: 404 });
        await expect(service.create(null, draft())).rejects.toMatchObject({ status: 401 });
    });
    it('enforces owner-only update, visibility and deletion', async () => {
        const patch = await published();
        await expect(service.update(bob, patch.id, { name: 'Taken', state: state(), expectedRevision: 1 })).rejects.toMatchObject({ status: 404 });
        await expect(service.setVisibility(bob, patch.id, { visibility: 'private', expectedRevision: 1 })).rejects.toMatchObject({ status: 404 });
        await expect(service.remove(bob, patch.id, { expectedRevision: 1 })).rejects.toMatchObject({ status: 404 });
        expect((await service.get(patch.id, null)).name).toBe('A patch');
    });
    it('only one concurrent revision succeeds and leaves precise state', async () => {
        const patch = await service.create(alice, draft());
        const results = await Promise.allSettled(['First', 'Second'].map(name => service.update(alice, patch.id, { name, state: state(), expectedRevision: 1 })));
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find(r => r.status === 'rejected').reason).toMatchObject({ status: 409, code: 'revision_conflict' });
        expect((await service.get(patch.id, alice)).revision).toBe(2);
    });
    it('retries create once without overwriting later edits and rejects reused request content', async () => {
        const input = draft(); const patch = await service.create(alice, input);
        await service.update(alice, patch.id, { name: 'Later revision', state: state(), expectedRevision: 1 });
        const retry = await service.create(alice, input); expect(retry.name).toBe('Later revision'); expect(retry.revision).toBe(2);
        expect((await service.list({ user: alice })).patches).toHaveLength(1);
        await expect(service.create(alice, { ...input, name: 'Changed request' })).rejects.toMatchObject({ code: 'idempotency_conflict' });
    });
    it('does not resurrect a deleted patch from a delayed create retry', async () => {
        const input = draft(); const patch = await service.create(alice, input);
        await service.remove(alice, patch.id, { expectedRevision: 1 });
        await expect(service.create(alice, input)).rejects.toMatchObject({ code: 'patch_deleted' });
        expect((await service.list({ user: alice })).patches).toHaveLength(0);
    });
    it('rejects cross-origin mutations before writing and preserves local config-disabled behavior', async () => {
        const response = await request('/api/patches', { user: 'alice', method: 'POST', body: draft(), origin: 'https://attacker.example' });
        expect(response.status).toBe(403); expect((await service.list({ user: alice })).patches).toHaveLength(0);
        const disabled = createHandler({ enabled: false });
        expect(await (await disabled(new Request('http://localhost:3000/api/config'))).json()).toMatchObject({ enabled: false, authEnabled: false });
        expect((await disabled(new Request('http://localhost:3000/api/me'))).status).toBe(503);
        expect(readConfig({ NODE_ENV: 'production', DATABASE_URL: 'secret' }).enabled).toBe(false);
    });
    it('accepts a PostgreSQL STORAGE_URL alias and rejects non-database URLs', () => {
        const env = { BETTER_AUTH_URL: 'https://rack.example', BETTER_AUTH_SECRET: 's'.repeat(32), GOOGLE_CLIENT_ID: 'test', GOOGLE_CLIENT_SECRET: 'test', STORAGE_URL: 'postgresql://user:secret@database.example/rack?sslmode=require' };
        expect(readConfig(env)).toMatchObject({ enabled: true, databaseUrl: env.STORAGE_URL });
        expect(readConfig({ ...env, STORAGE_URL: 'https://objects.example/bucket' }).enabled).toBe(false);
        expect(readConfig({ ...env, DATABASE_URL: 'invalid' }).enabled).toBe(false);
    });
    it('supports Neon Object Storage AWS variables with explicit private bucket and safe endpoints', () => {
        const env = { NODE_ENV: 'production', AWS_ENDPOINT_URL_S3: 'https://branch-storage.example', AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret', AWS_REGION: 'us-east-2', S3_BUCKET: 'rack-previews' };
        expect(readImageConfig(env)).toMatchObject({ enabled: true, endpoint: env.AWS_ENDPOINT_URL_S3, region: 'us-east-2', forcePathStyle: true });
        expect(readImageConfig({ ...env, S3_BUCKET: '' }).enabled).toBe(false);
        expect(readImageConfig({ ...env, AWS_ENDPOINT_URL_S3: 'http://branch-storage.example' }).enabled).toBe(false);
        expect(readImageConfig({ ...env, AWS_ENDPOINT_URL_S3: 'https://user:password@branch-storage.example' }).enabled).toBe(false);
    });
    it('never turns email into public creator credit', async () => {
        const patch = await service.create({ id: 'secret-subject', name: 'private@example.com' }, draft());
        expect(patch.authorName).toBe('Patch maker');
        await expect(service.create(alice, draft({ authorName: 'person@example.com' }))).rejects.toMatchObject({ status: 400 });
    });
    it('restores Vercel rewrite paths without changing request bodies or overriding original paths', async () => {
        const rewritten = forwardedRequest(new Request('https://rack.example/api?__path=/api/patches&q=phrase', { method: 'POST', headers: { origin: 'https://rack.example', 'content-type': 'application/json' }, body: '{"name":"test"}' }));
        expect(rewritten.url).toBe('https://rack.example/api/patches?q=phrase');
        expect(await rewritten.json()).toEqual({ name: 'test' });
        expect(rewritten.headers.get('origin')).toBe('https://rack.example');
        expect(forwardedRequest(new Request('https://rack.example/api/me?__path=/api/patches')).url).toBe('https://rack.example/api/me');
    });
    it('rejects duplicate, external and traversal rewrite parameters with a bounded JSON response', async () => {
        for (const query of ['__path=/api/me&__path=/api/patches', '__path=https://attacker.example', '__path=/api/../secret', '__path=/api/%255c..%255csecret', '__path=']) {
            const response = await apiPatches.fetch(new Request(`https://rack.example/api/patches?${query}`));
            expect(response.status).toBe(400); expect((await response.json()).error.code).toBe('invalid_route');
            expect(response.headers.get('cache-control')).toContain('no-store');
        }
    });
    it('keeps creator names account-wide instead of accepting per-patch display-name edits', async () => {
        const patch = await service.create(alice, draft());
        const changed = await service.update(alice, patch.id, { state: state(), authorName: 'Alice Instruments', expectedRevision: 1 });
        expect(changed.authorName).toBe('Alice');
        expect(changed.provenance.originalCreatorName).toBe('Alice');
        await service.updateProfile(alice, { name: 'Alice Instruments' });
        expect(await service.get(patch.id, alice)).toMatchObject({ authorName: 'Alice Instruments', revision: 2,
            provenance: { originalCreatorName: 'Alice Instruments' } });
    });
});

describe('publication, previews and social pages', () => {
    it('runs bounded scheduled cleanup only with the server secret, without a user session', async () => {
        const cleanup = vi.fn(async () => ({ removed: 0, pendingObjects: 0 }));
        const authenticate = vi.fn();
        const secret = 'x'.repeat(48);
        const secured = createHandler({ service: { cleanupPreviews: cleanup }, authenticate, cleanupSecret: secret });
        const url = 'https://rack.example/api/internal/cleanup-previews';
        for (const authorization of ['', 'Bearer wrong', `Bearer ${'y'.repeat(48)}`]) {
            expect((await secured(new Request(url, { headers: { authorization } }))).status).toBe(401);
        }
        expect(cleanup).not.toHaveBeenCalled(); expect(authenticate).not.toHaveBeenCalled();
        const result = await secured(new Request(url, { headers: { authorization: `Bearer ${secret}` } }));
        expect(result.status).toBe(200); expect(cleanup).toHaveBeenCalledTimes(1);
        expect(result.headers.get('cache-control')).toContain('no-store');
        const unconfigured = createHandler({ service: { cleanupPreviews: cleanup } });
        expect((await unconfigured(new Request(url, { headers: { authorization: 'Bearer ' } }))).status).toBe(401);
        expect(cleanup).toHaveBeenCalledTimes(1);
    });
    it('precomputes bounded thumbnail, full and social sizes only on upload', async () => {
        png = await sharp({ create: { width: 1800, height: 1500, channels: 3, background: '#f0eee2' } }).png().toBuffer();
        const writes = vi.spyOn(images, 'put');
        const patch = await published();
        const saved = await store.getPreview(patch.previewId);
        expect(writes).toHaveBeenCalledTimes(3);
        expect(saved.variants.thumbnail).toMatchObject({ contentType: 'image/webp', height: 420 });
        expect(saved.variants.thumbnail.width).toBeLessThanOrEqual(640);
        expect(saved.variants.full.width).toBeLessThanOrEqual(1600);
        expect(saved.variants.full.height).toBeLessThanOrEqual(1600);
        expect(saved.variants.social).toMatchObject({ width: 1200, height: 630, contentType: 'image/png' });
        expect(saved.bytes).toBeLessThanOrEqual(LIMITS.imageBytes);
        for (const [variant, path] of Object.entries(patch.images)) {
            const response = await request(path);
            const metadata = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
            expect(metadata.format).toBe(variant === 'thumbnail' ? 'webp' : 'png');
        }
        expect(writes).toHaveBeenCalledTimes(3);
        expect(forwardedRequest(new Request(`https://rack.example/api?__path=${patch.images.thumbnail}`)).url).toBe(`https://rack.example${patch.images.thumbnail}`);
    });
    it('reuses immutable bytes and revalidates cached browser images without reading Blob', async () => {
        const patch = await published();
        const reads = vi.spyOn(images, 'get');
        const first = await request(patch.images.thumbnail);
        const firstBytes = Buffer.from(await first.arrayBuffer());
        const etag = first.headers.get('etag');
        expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
        const second = await request(patch.images.thumbnail);
        expect(Buffer.from(await second.arrayBuffer())).toEqual(firstBytes);
        for (const validator of [etag, `W/${etag}`, `"older", ${etag}`, '*']) {
            const cached = await request(patch.images.thumbnail, { headers: { 'if-none-match': validator } });
            expect(cached.status).toBe(304);
            expect((await cached.arrayBuffer()).byteLength).toBe(0);
            expect(cached.headers.get('etag')).toBe(etag);
            expect(cached.headers.get('vary')).toBe('Cookie');
            expect(cached.headers.get('cache-control')).toContain('must-revalidate');
            expect(cached.headers.get('cdn-cache-control')).toBe('no-store');
        }
        expect(reads).toHaveBeenCalledTimes(1);
        expect((await request(patch.images.thumbnail, { headers: { 'if-none-match': '"wrong"' } })).status).toBe(200);
        expect(reads).toHaveBeenCalledTimes(1);
    });
    it('checks access on warm and conditional cache hits after privacy changes and deletion', async () => {
        const patch = await published();
        const initial = await request(patch.images.thumbnail);
        const headers = { 'if-none-match': initial.headers.get('etag') };
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        for (const user of [undefined, 'bob']) {
            expect((await request(patch.images.thumbnail, { user, headers })).status).toBe(404);
            expect((await request(patch.images.thumbnail, { user })).status).toBe(404);
        }
        const owner = await request(patch.images.thumbnail, { user: 'alice', headers });
        expect(owner.status).toBe(304);
        expect(owner.headers.get('cross-origin-resource-policy')).toBe('same-origin');
        expect(owner.headers.has('access-control-allow-origin')).toBe(false);
        await service.remove(alice, patch.id, { expectedRevision: 2 });
        expect((await request(patch.images.thumbnail, { user: 'alice', headers })).status).toBe(404);
    });
    it('answers HEAD without downloading any image and keeps legacy PNG previews working', async () => {
        const patch = await published();
        // Existing stored previews have PNG bytes and no contentType metadata.
        const saved = await store.getPreview(patch.previewId);
        saved.variants.thumbnail = { ...saved.variants.full };
        delete saved.variants.thumbnail.contentType;
        await store.transaction(tx => tx.putPreview(saved));
        const reads = vi.spyOn(images, 'get');
        const head = await request(patch.images.thumbnail, { method: 'HEAD' });
        expect(head.status).toBe(200); expect(head.headers.get('content-type')).toBe('image/png');
        expect(Number(head.headers.get('content-length'))).toBe(saved.variants.thumbnail.bytes);
        expect(reads).not.toHaveBeenCalled();
        const conditional = await request(patch.images.thumbnail, { headers: { 'if-none-match': head.headers.get('etag') } });
        expect(conditional.status).toBe(304); expect(reads).not.toHaveBeenCalled();
        const legacy = await request(`${patch.images.thumbnail}.png`);
        expect(legacy.status).toBe(200); expect(legacy.headers.get('content-type')).toBe('image/png');
        expect((await sharp(Buffer.from(await legacy.arrayBuffer())).metadata()).format).toBe('png');
    });
    it('backfills a light-only patch at the same state hash and revokes both palettes together', async () => {
        const patch = await published();
        const previous = await request(patch.images.thumbnail);
        expect(patch.images.dark).toBeUndefined();
        await expect(service.uploadPreview(alice, { state: patch.state }, png, Buffer.from('bad raster'))).rejects.toMatchObject({ code: 'invalid_image' });
        expect((await service.get(patch.id, alice)).previewId).toBe(patch.previewId);
        const dark = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#171813' } }).png().toBuffer();
        const nextPreview = await service.uploadPreview(alice, { state: patch.state }, png, dark);
        const next = await service.update(alice, patch.id, { state: state(), previewId: nextPreview.id, expectedRevision: 1 });
        expect(next.stateHash).toBe(patch.stateHash);
        for (const variant of ['thumbnail', 'full', 'social']) {
            expect(next.images[variant]).not.toBe(patch.images[variant]);
            expect((await request(patch.images[variant], { user: 'alice', headers: { 'if-none-match': previous.headers.get('etag') } })).status).toBe(404);
            expect((await request(next.images[variant])).status).toBe(200);
            const darkPath = next.images.dark[variant];
            expect(new URL(forwardedRequest(new Request(`https://rack.example/api?__path=${darkPath}`)).url).pathname).toBe(darkPath);
            expect((await request(darkPath)).status).toBe(200);
        }
        expect((await request(next.images.thumbnail)).headers.get('etag')).not.toBe(previous.headers.get('etag'));
        const copy = await service.copy(bob, next.id, { requestId: ulid(), expectedRevision: next.revision });
        await service.setVisibility(alice, next.id, { expectedRevision: next.revision, visibility: 'private' });
        expect((await request(next.images.dark.full)).status).toBe(404);
        expect((await request(copy.images.dark.full, { user: 'bob' })).status).toBe(200);
    });
    it('allows public social embeds but keeps private images same-origin for GET and HEAD', async () => {
        const patch = await published();
        const path = patch.images.social;
        for (const method of ['GET', 'HEAD']) {
            const response = await request(path, { method });
            expect(response.status).toBe(200);
            expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
            expect(response.headers.get('access-control-allow-origin')).toBe('*');
            expect(response.headers.get('cache-control')).toBe('private, no-cache, max-age=0, must-revalidate');
            expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
            const body = await response.arrayBuffer();
            expect(body.byteLength > 0).toBe(method === 'GET');
        }
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        for (const method of ['GET', 'HEAD']) {
            const owner = await request(path, { method, user: 'alice' });
            expect(owner.status).toBe(200);
            expect(owner.headers.get('cross-origin-resource-policy')).toBe('same-origin');
            expect(owner.headers.has('access-control-allow-origin')).toBe(false);
            expect(owner.headers.get('cache-control')).toContain('must-revalidate');
            expect((await request(path, { method })).status).toBe(404);
            expect((await request(path, { method, user: 'bob' })).status).toBe(404);
        }
    });
    it('uses private image headers when an owner download is privatized in flight', async () => {
        const patch = await published();
        const originalGet = images.get.bind(images);
        let downloaded, release;
        const started = new Promise(resolve => { downloaded = resolve; });
        images.get = async key => { const bytes = await originalGet(key); downloaded(); await new Promise(resolve => { release = resolve; }); return bytes; };
        const pending = request(patch.images.social, { user: 'alice' });
        await started;
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        release();
        const response = await pending;
        expect(response.status).toBe(200);
        expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
        expect(response.headers.has('access-control-allow-origin')).toBe(false);
    });
    async function renderSavedRoute(patchId, { details = false } = {}) {
        // Mirror SvelteKit's /patches/[id]/+server.js: anonymous summary read feeds initial HTML.
        const summary = await request(`/api/patches/${patchId}?view=summary`);
        const record = summary.ok ? await summary.json() : null;
        const patch = record?.visibility === 'public' ? record : null;
        const status = patch ? 200 : summary.ok || summary.status === 404 ? 404 : 503;
        if (details) return patchResponse(patchHtml(patch, 'https://rack.example', patchId, status), status, true);
        return rackResponse(await rackShell(), {
            head: patchHead(patch, 'https://rack.example', patchId), body: '', origin: 'https://rack.example', patchId, status
        });
    }
    it('serves the saved rack editor at its canonical path without exposing private metadata', async () => {
        const patch = await published();
        const path = `/patches/${patch.id}`;
        const summary = await (await request('/api' + path + '?view=summary')).json();
        expect(summary).toMatchObject({ id: patch.id, visibility: 'public', name: patch.name, images: patch.images });
        expect(summary).not.toHaveProperty('state');
        expect(summary).not.toHaveProperty('stateHash');
        const response = await renderSavedRoute(patch.id);
        expect(response.status).toBe(200);
        const html = await response.text();
        expect(html).toContain('id="rackView"');
        expect(html).not.toContain('id="patch-detail"');
        expect(html).toContain('src="/js/app/app.js"');
        expect(html).toContain('href="/styles/patch-library.css"');
        expect(html).toContain(`property="og:url" content="https://rack.example/patches/${patch.id}"`);
        expect(html).not.toContain('#saved=');
        expect(html.match(/<title>/g)).toHaveLength(1);
        const details = await (await renderSavedRoute(patch.id, { details: true })).text();
        expect(details).toContain('id="patch-detail"');
        expect(details).toContain(`href="${path}">Open in rack`);
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        expect((await request('/api' + path + '?view=summary')).status).toBe(404);
        const privateHtml = await (await renderSavedRoute(patch.id)).text();
        expect(privateHtml).toContain('id="rackView"');
        expect(privateHtml).toContain('name="robots" content="noindex,nofollow"');
        expect(privateHtml).not.toContain('og:title');
        expect(privateHtml).not.toContain(patch.name);
    });
    it('requires exact state-matching previews and keeps failed public saves atomic', async () => {
        await expect(service.create(alice, draft({ visibility: 'public' }))).rejects.toMatchObject({ code: 'preview_required' });
        const patch = await published(); const changed = state(); changed.params.osc.coarse = 0.5;
        await expect(service.update(alice, patch.id, { state: changed, expectedRevision: 1, previewId: patch.previewId })).rejects.toMatchObject({ code: 'preview_mismatch' });
        expect((await service.get(patch.id, null)).state.params.osc.coarse).toBe(0.35);
        await expect(service.create(bob, draft({ visibility: 'public', previewId: patch.previewId }))).rejects.toMatchObject({ code: 'preview_not_found' });
    });
    it('reencodes rack rasters as bounded PNG variants, refuses SVG and oversized images', async () => {
        const patch = await published();
        const raster = await service.image(null, patch.id, patch.previewId, 'social');
        expect(await sharp(raster).metadata()).toMatchObject({ width: 1200, height: 630, format: 'png' });
        await expect(service.uploadPreview(alice, { state: state() }, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"></svg>'))).rejects.toMatchObject({ status: 400 });
        await expect(service.uploadPreview(alice, { state: state() }, Buffer.alloc(LIMITS.uploadBytes + 1))).rejects.toMatchObject({ status: 413 });
    });
    it('revokes catalogue, raw JSON, image, copy and social metadata on privatization', async () => {
        const patch = await published();
        const htmlBefore = await (await renderSavedRoute(patch.id)).text();
        expect(htmlBefore).toContain('name="twitter:card" content="summary_large_image"');
        expect(htmlBefore).toContain('property="og:image"'); expect(htmlBefore).toContain('A patch');
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        expect((await service.list({ publicOnly: true })).patches).toHaveLength(0);
        expect((await request(`/api/patches/${patch.id}`)).status).toBe(404);
        expect((await request(patch.images.full)).status).toBe(404);
        expect((await request(patch.images.full, { user: 'alice' })).status).toBe(200);
        await expect(service.copy(bob, patch.id, { requestId: ulid(), expectedRevision: 2 })).rejects.toMatchObject({ status: 404 });
        const hidden = await renderSavedRoute(patch.id); expect(hidden.status).toBe(404);
        const htmlAfter = await hidden.text(); expect(htmlAfter).not.toContain('A patch'); expect(htmlAfter).not.toContain('og:image');
        expect(hidden.headers.get('cache-control')).toContain('no-store');
    });
    it('escapes public text in initial metadata and uses only canonical saved URLs', async () => {
        const image = await preview();
        const patch = await service.create(alice, draft({ name: '<script>alert(1)</script>', visibility: 'public', previewId: image.id }));
        const html = await (await renderSavedRoute(patch.id)).text();
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;'); expect(html).not.toContain('<script>alert');
        expect(html).toContain(`property="og:url" content="https://rack.example/patches/${patch.id}"`); expect(html).not.toContain('#patch=');
    });
    it('hides stale and unattached images, but private owners may load active images', async () => {
        const first = await preview(); const second = await preview();
        const patch = await service.create(alice, draft({ previewId: first.id }));
        await expect(service.image(alice, patch.id, second.id, 'full')).rejects.toMatchObject({ status: 404 });
        await service.update(alice, patch.id, { state: state(), expectedRevision: 1, previewId: second.id });
        await expect(service.image(alice, patch.id, first.id, 'full')).rejects.toMatchObject({ status: 404 });
        expect((await service.image(alice, patch.id, second.id, 'full')).length).toBeGreaterThan(0);
    });
    it('revokes a public image that is privatized while object storage is still responding', async () => {
        const patch = await published();
        const originalGet = images.get.bind(images);
        let downloaded, release;
        const started = new Promise(resolve => { downloaded = resolve; });
        images.get = async key => { const bytes = await originalGet(key); downloaded(); await new Promise(resolve => { release = resolve; }); return bytes; };
        const pending = service.image(null, patch.id, patch.previewId, 'full');
        await started;
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        release();
        await expect(pending).rejects.toMatchObject({ status: 404 });
    });
});

describe('private forks and reactions', () => {
    it('keeps a test/local copy private until a later content save even without a cloud parent', async () => {
        const image = await preview();
        const copy = await service.create(alice, draft({ copy: true, visibility: 'public', previewId: image.id }));
        expect(copy.visibility).toBe('private'); expect(copy.requiresSaveBeforePublish).toBe(true);
        expect(copy.provenance.parentId).toBeNull(); expect(copy.savedAfterCopyAt).toBeNull();
        await expect(service.setVisibility(alice, copy.id, { expectedRevision: 1, visibility: 'public' })).rejects.toMatchObject({ code: 'copy_needs_save' });
        const stillPrivate = await service.setVisibility(alice, copy.id, { expectedRevision: 1, visibility: 'private' });
        expect(stillPrivate.requiresSaveBeforePublish).toBe(true);
        const saved = await service.update(alice, copy.id, { expectedRevision: 2, state: copy.state, visibility: 'public' });
        expect(saved.visibility).toBe('public'); expect(saved.requiresSaveBeforePublish).toBe(false); expect(saved.savedAfterCopyAt).toBeTruthy();
    });
    it('does not impose the copy publication gate on an ordinary new save', async () => {
        const image = await preview();
        const patch = await service.create(alice, draft({ previewId: image.id }));
        expect(patch.requiresSaveBeforePublish).toBe(false);
        expect((await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'public' })).visibility).toBe('public');
        await expect(service.create(alice, draft({ copy: 'yes' }))).rejects.toMatchObject({ status: 400 });
    });
    it('makes every copy private and blocks publication until an explicit later content save', async () => {
        const source = await published();
        const copy = await service.copy(bob, source.id, { requestId: ulid(), expectedRevision: 1, visibility: 'public' });
        expect(copy.visibility).toBe('private'); expect(copy.savedAfterCopyAt).toBeNull(); expect(copy.likeCount).toBe(0); expect(copy.requiresSaveBeforePublish).toBe(true);
        expect(copy.previewId).not.toBe(source.previewId);
        await expect(service.setVisibility(bob, copy.id, { expectedRevision: 1, visibility: 'public' })).rejects.toMatchObject({ code: 'copy_needs_save' });
        const saved = await service.update(bob, copy.id, { state: copy.state, expectedRevision: 1, visibility: 'public' });
        expect(saved.savedAfterCopyAt).toBeTruthy(); expect(saved.visibility).toBe('public'); expect(saved.requiresSaveBeforePublish).toBe(false);
    });
    it('preserves root credit through forks of forks after original deletion and parent privatization', async () => {
        const source = await published();
        const first = await service.copy(bob, source.id, { requestId: ulid(), expectedRevision: 1 });
        const parent = await service.update(bob, first.id, { state: first.state, expectedRevision: 1, visibility: 'public' });
        const fork = await service.copy(charlie, parent.id, { requestId: ulid(), expectedRevision: 2 });
        await service.remove(alice, source.id, { expectedRevision: 1 });
        await service.setVisibility(bob, parent.id, { expectedRevision: 2, visibility: 'private' });
        const result = await service.get(fork.id, charlie);
        expect(result.provenance).toMatchObject({ rootId: source.id, parentId: first.id, originalCreatorName: 'Alice', parentCreatorName: 'Bob', parentAvailable: false, rootAvailable: false });
        expect(await service.image(charlie, fork.id, fork.previewId, 'full')).toBeTruthy();
    });
    it('preserves edited state when forking from the editor, and original state for catalogue copies', async () => {
        const source = await published(); const changed = state(); changed.params.osc.coarse = 0.8;
        const edited = await service.copy(bob, source.id, { requestId: ulid(), expectedRevision: 1, state: changed });
        const unchanged = await service.copy(bob, source.id, { requestId: ulid(), expectedRevision: 1 });
        expect(edited.state.params.osc.coarse).toBe(0.8); expect(edited.previewId).toBeNull();
        expect(unchanged.state.params.osc.coarse).toBe(0.35); expect(unchanged.previewId).toBeTruthy();
    });
    it('retains independent fork raster objects during source cleanup, then removes unused objects', async () => {
        const source = await published(); const copy = await service.copy(bob, source.id, { requestId: ulid(), expectedRevision: 1 });
        await service.remove(alice, source.id, { expectedRevision: 1 });
        clock = new Date(clock.getTime() + 86400001); await service.cleanupPreviews();
        expect(images.objects.size).toBe(3); expect(await service.image(bob, copy.id, copy.previewId, 'social')).toBeTruthy();
        await service.remove(bob, copy.id, { expectedRevision: 1 }); await service.cleanupPreviews(); expect(images.objects.size).toBe(0);
    });
    it('keeps failed object deletions retryable without restoring dangling preview associations', async () => {
        const image = await preview();
        clock = new Date(clock.getTime() + 86400001);
        const originalDelete = images.delete.bind(images); let fail = true;
        images.delete = async key => { if (fail) throw new Error('temporary storage failure'); await originalDelete(key); };
        const first = await service.cleanupPreviews();
        expect(first).toEqual({ removed: 1, pendingObjects: 3 }); expect(await store.getPreview(image.id)).toBeUndefined();
        await expect(service.create(alice, draft({ previewId: image.id, visibility: 'public' }))).rejects.toMatchObject({ code: 'preview_not_found' });
        fail = false;
        expect(await service.cleanupPreviews()).toEqual({ removed: 0, pendingObjects: 0 }); expect(images.objects.size).toBe(0);
    });
    it('queues attempted upload objects for cleanup when the provider loses an upload response', async () => {
        images.put = async (key, bytes) => { images.objects.set(key, bytes); throw new Error('lost response'); };
        images.delete = async () => { throw new Error('provider unavailable'); };
        await expect(preview()).rejects.toThrow('lost response');
        expect(await store.listPreviews()).toHaveLength(0); expect(await store.listGarbage()).toHaveLength(1);
        images.delete = async key => { images.objects.delete(key); };
        expect(await service.cleanupPreviews()).toEqual({ removed: 0, pendingObjects: 0 }); expect(images.objects.size).toBe(0);
    });
    it('likes once per other user, independently from revisions, and retains likes while private', async () => {
        const patch = await published();
        await expect(service.like(alice, patch.id, true)).rejects.toMatchObject({ code: 'own_patch_like' });
        await service.like(bob, patch.id, true); expect(await service.like(bob, patch.id, true)).toEqual({ likeCount: 1, likedByMe: true });
        expect((await service.get(patch.id, null)).revision).toBe(1);
        await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        await expect(service.like(bob, patch.id, true)).rejects.toMatchObject({ status: 404 });
        const visible = await service.setVisibility(alice, patch.id, { expectedRevision: 2, visibility: 'public' });
        expect(visible.likeCount).toBe(1); expect(await service.like(bob, patch.id, false)).toEqual({ likeCount: 0, likedByMe: false });
    });
    it('retries forks idempotently after source removal without losing lineage', async () => {
        const source = await published(); const input = { requestId: ulid(), expectedRevision: 1 };
        const fork = await service.copy(bob, source.id, input); await service.remove(alice, source.id, { expectedRevision: 1 });
        expect((await service.copy(bob, source.id, input)).id).toBe(fork.id);
    });
});

describe('bounded validation, catalogue and quotas', () => {
    it.each(['private', 'public'])('rejects custom plugins from %s account saves without storing them', async visibility => {
        const custom = state(); custom.plugins.custom = 1;
        const response = await request('/api/patches', { user: 'alice', method: 'POST', body: draft({ state: custom, visibility }) });
        expect(response.status).toBe(400);
        expect((await response.json()).error).toMatchObject({ code: 'unsupported_module', message: expect.stringContaining('GitHub pull request') });
        expect((await service.list({ user: alice })).patches).toHaveLength(0);
    });
    it('rejects unknown module types disguised as core and custom owners in an injected registry', () => {
        const custom = state(); custom.modules[0].type = 'custom-vco';
        expect(() => validateState(custom)).toThrow(expect.objectContaining({ status: 400, code: 'unsupported_module' }));
        const metadata = createMetadataRegistry();
        const customContracts = { ...metadata, getPluginForModule: () => 'custom',
            getPlugin: key => key === 'custom' ? { manifest: { patchVersion: 1 } } : metadata.getPlugin(key) };
        const knownCustom = state(); knownCustom.plugins.custom = 1;
        expect(() => validateState(knownCustom, customContracts)).toThrow(expect.objectContaining({ code: 'unsupported_module' }));
        // Omitting the custom dependency must not make its module eligible either.
        expect(() => validateState(state(), customContracts)).toThrow(expect.objectContaining({ code: 'unsupported_module' }));
    });
    it('rejects custom preview uploads and updates before changing stored data', async () => {
        const patch = await service.create(alice, draft());
        const before = await store.getPatch(patch.id);
        const custom = state(); custom.plugins.custom = 1;
        await expect(preview(alice, custom)).rejects.toMatchObject({ status: 400, code: 'unsupported_module' });
        expect(await store.listPreviews()).toHaveLength(0); expect(images.objects.size).toBe(0);
        await expect(service.update(alice, patch.id, { state: custom, expectedRevision: 1 })).rejects.toMatchObject({ status: 400, code: 'unsupported_module' });
        expect(await store.getPatch(patch.id)).toEqual(before);
    });
    it('rejects copying or publishing a stored custom patch but still allows hiding and deleting it', async () => {
        const patch = await published();
        const record = await store.getPatch(patch.id);
        record.state.plugins.custom = 1; record.stateHash = hash(record.state);
        await store.transaction(tx => tx.putPatch(record));
        const previewsBefore = await store.listPreviews();
        await expect(service.copy(bob, patch.id, { requestId: ulid(), expectedRevision: 1 })).rejects.toMatchObject({ code: 'unsupported_module' });
        expect((await service.list({ user: bob })).patches).toHaveLength(0);
        expect(await store.listPreviews()).toEqual(previewsBefore);
        expect(await store.getPatch(patch.id)).toEqual(record);
        const hidden = await service.setVisibility(alice, patch.id, { expectedRevision: 1, visibility: 'private' });
        expect(hidden.visibility).toBe('private'); expect(hidden.state).toEqual(record.state);
        await expect(service.setVisibility(alice, patch.id, { expectedRevision: 2, visibility: 'public' })).rejects.toMatchObject({ code: 'unsupported_module' });
        expect(await store.getPatch(patch.id)).toMatchObject({ visibility: 'private', revision: 2, stateHash: record.stateHash });
        expect(await service.remove(alice, patch.id, { expectedRevision: 2 })).toEqual({ deleted: true });
    });
    it('rejects unsafe keys, invalid contracts, duplicate cable inputs, rows, parameters and MIDI', () => {
        const invalid = state(); invalid.modules[0].row = -1; expect(() => validateState(invalid)).toThrow('row');
        const wrongParam = state(); wrongParam.params.osc.madeUp = 1; expect(() => validateState(wrongParam)).toThrow('parameter');
        const plugin = state(); plugin.plugins.core = 2; expect(() => validateState(plugin)).toThrow('contract');
        const badNumber = state(); badNumber.params.osc.coarse = Infinity; expect(() => validateState(badNumber)).toThrow('finite');
        const midi = state(); midi.midiMappings['0:1'] = { moduleId: 'missing', paramId: 'fine', min: 0, max: 1 }; expect(() => validateState(midi)).toThrow('MIDI');
        expect(() => validateState(JSON.parse('{"__proto__":{}}'))).toThrow('Unsafe');
        const cables = state(); cables.modules.push({ id: 'filter', type: 'vcf', row: 1, index: 1 });
        cables.cables = [{ fromModule: 'osc', fromPort: 'sine', toModule: 'filter', toPort: 'audio' }, { fromModule: 'osc', fromPort: 'sine', toModule: 'filter', toPort: 'audio' }];
        expect(() => validateState(cables)).toThrow();
    });
    it('lists only public patches with stable bounded pages, literal search and no state payloads', async () => {
        const image = await preview();
        await service.create(alice, draft({ name: 'Hidden phrase' }));
        for (let i = 0; i < 3; i++) await service.create(alice, draft({ name: `Public phrase ${i}`, visibility: 'public', previewId: image.id }));
        const first = await service.list({ publicOnly: true, query: 'phrase', limit: 2 });
        const second = await service.list({ publicOnly: true, query: 'phrase', limit: 2, before: first.nextCursor });
        expect(first.patches).toHaveLength(2); expect(second.patches).toHaveLength(1);
        expect(new Set([...first.patches, ...second.patches].map(p => p.id)).size).toBe(3);
        expect(first.patches[0]).not.toHaveProperty('state'); expect(first.patches[0]).toHaveProperty('moduleCount', 1);
        expect((await service.list({ publicOnly: true, query: '%' })).patches).toHaveLength(0);
        await expect(service.list({ publicOnly: true, limit: 100000 })).rejects.toMatchObject({ status: 400 });
    });
    it('enforces write rate limits across requests in the shared store', async () => {
        const patch = await service.create(alice, draft());
        for (let n = 1; n < 30; n++) await service.update(alice, patch.id, { state: state(), expectedRevision: n });
        await expect(service.update(alice, patch.id, { state: state(), expectedRevision: 30 })).rejects.toMatchObject({ status: 429 });
    });
    it('enforces patch quota atomically under concurrent creates', async () => {
        for (let n = 0; n < 99; n++) { clock = new Date(clock.getTime() + 61000); await service.create(alice, draft()); }
        const results = await Promise.allSettled([service.create(alice, draft()), service.create(alice, draft())]);
        expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find(r => r.status === 'rejected').reason).toMatchObject({ code: 'patch_quota' });
    });
    it('bounds actual bytes even when Content-Length is missing', async () => {
        const response = await request('/api/patches', { user: 'alice', method: 'POST', body: { garbage: 'x'.repeat(300000) } });
        expect(response.status).toBe(413);
    });
    it('handles the multipart preview API followed by public JSON save and image fetch', async () => {
        const form = new FormData(); form.set('state', JSON.stringify(state())); form.set('image', new Blob([png], { type: 'image/png' }), 'rack.png');
        const uploaded = await handler(new Request('https://rack.example/api/patch-previews', { method: 'POST', headers: { origin: 'https://rack.example', 'x-test-user': 'alice' }, body: form }));
        expect(uploaded.status).toBe(201); const image = await uploaded.json();
        const response = await request('/api/patches', { user: 'alice', method: 'POST', body: draft({ visibility: 'public', previewId: image.id }) });
        expect(response.status).toBe(201); const patch = await response.json();
        const result = await request(patch.images.thumbnail); expect(result.status).toBe(200); expect(result.headers.get('content-type')).toBe('image/webp');
    });
});
