// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { ulid } from 'ulid';
import {
    compose,
    forwardedRequest,
    json,
    route,
    vercelHandler,
    withConfigured,
    withCronSecret,
    withEmptyBody,
    withErrorBoundary,
    withForwardedRoute,
    withJsonBody,
    withSameOrigin,
    withSession
} from '../../server/middleware/index.js';
import { hasSessionCookie } from '../../server/runtime/auth.js';
import { MemoryStore } from '../../server/storage/memory-store.js';
import { MemoryImageStore } from '../../server/storage/local-image-store.js';
import { createImageService } from '../../server/services/image-service.js';
import { createPatchReadService } from '../../server/services/patch-read-service.js';
import { createPatchService } from '../../server/services/patch-service.js';
import { createHandler } from '../../server/handlers/dev-handler.js';
import { createImageHandler } from '../../server/handlers/images.js';
import { createPublicReadApi } from '../../server/handlers/site.js';
import apiConfig from '../../api/config.js';
import apiMe from '../../api/me.js';
import apiPublicPatches from '../../api/public-patches.js';
import apiPatchPreviews from '../../api/patch-previews.js';
import apiPatchesIndex from '../../api/patches/index.js';
import apiPatchById from '../../api/patches/[id]/index.js';
import apiPatchPreviewsBackfill from '../../api/patches/[id]/previews.js';
import apiAuth from '../../api/auth.js';
import apiCleanupPreviews from '../../api/internal/cleanup-previews.js';
import apiImages from '../../api/images.js';
import apiSite from '../../api/site.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const sampleState = () => ({
    version: 3,
    plugins: { core: 1 },
    modules: [{ id: 'osc', type: 'vco', row: 1, index: 0 }],
    params: { osc: { coarse: 0.35, fine: 0 } },
    cables: [],
    midiMappings: {}
});

async function collectImportGraph(entryRelativePath) {
    const visitedFiles = new Set();
    const externalSpecifiers = new Set();
    const importRegex = /(?:import\s+(?:[^'"]*?\s+from\s+)?|export\s+[^'"]*?\s+from\s+|import\s*\()\s*['"]([^'"]+)['"]/g;

    async function walk(filePath) {
        const normalized = resolve(filePath);
        if (visitedFiles.has(normalized)) return;
        visitedFiles.add(normalized);
        const source = await readFile(normalized, 'utf8');
        let match;
        while ((match = importRegex.exec(source))) {
            const spec = match[1];
            if (spec.startsWith('./') || spec.startsWith('../')) {
                const target = resolve(dirname(normalized), spec);
                if (target.endsWith('.js') || target.endsWith('.mjs')) {
                    try {
                        await walk(target);
                    } catch {
                        visitedFiles.add(target);
                    }
                }
            } else {
                externalSpecifiers.add(spec);
            }
        }
    }

    await walk(resolve(ROOT, entryRelativePath));
    return {
        files: [...visitedFiles].map(file => file.slice(ROOT.length + 1)),
        packages: [...externalSpecifiers]
    };
}

describe('server middleware primitives', () => {
    it('runs middleware in order with a fresh context per request and rejects duplicate next() calls', async () => {
        const trace = [];
        const handler = compose(
            async (_req, ctx) => {
                trace.push(`handler:${ctx.id}`);
                return json({ id: ctx.id, tag: ctx.tag });
            },
            async (_req, ctx, next) => {
                ctx.tag = `mw1-${ctx.id}`;
                trace.push(`before1:${ctx.id}`);
                const res = await next();
                trace.push(`after1:${ctx.id}`);
                return res;
            },
            async (_req, ctx, next) => {
                ctx.tag += '+mw2';
                trace.push(`before2:${ctx.id}`);
                return next();
            }
        );

        const res = await handler(new Request('https://rack.example/api/test'), { id: 'req-1' });
        expect(await res.json()).toEqual({ id: 'req-1', tag: 'mw1-req-1+mw2' });
        expect(trace).toEqual(['before1:req-1', 'before2:req-1', 'handler:req-1', 'after1:req-1']);

        const buggy = compose(async () => json({ ok: true }), async (_req, _ctx, next) => {
            await next();
            return next();
        });
        await expect(buggy(new Request('https://rack.example/api/test'))).rejects.toThrow('next() more than once');
    });

    it('fans out a single resource route table to multiple handlers with 404 vs 405 semantics', async () => {
        const id = ulid();
        const router = compose(
            route({
                'GET /api/patches/:id(ulid)': async (_req, ctx) => json({ action: 'get', id: ctx.params.id }),
                'PUT /api/patches/:id(ulid)/like': async (_req, ctx) => json({ action: 'like', id: ctx.params.id })
            }),
            withErrorBoundary({ label: 'route-test' })
        );

        const okGet = await router(new Request(`https://rack.example/api/patches/${id}`));
        expect(okGet.status).toBe(200);
        expect(await okGet.json()).toEqual({ action: 'get', id });

        const okLike = await router(new Request(`https://rack.example/api/patches/${id}/like`, { method: 'PUT' }));
        expect(okLike.status).toBe(200);
        expect(await okLike.json()).toEqual({ action: 'like', id });

        const wrongMethod = await router(new Request(`https://rack.example/api/patches/${id}`, { method: 'DELETE' }));
        expect(wrongMethod.status).toBe(405);

        const invalidId = await router(new Request('https://rack.example/api/patches/not-a-ulid'));
        expect(invalidId.status).toBe(404);
    });

    it('isolates forwarded route rewriting and prevents spoofing direct routes via __path', () => {
        const restored = forwardedRequest(new Request('https://rack.example/api/auth?__path=/api/auth/session&foo=1'));
        expect(restored.url).toBe('https://rack.example/api/auth/session?foo=1');

        // Direct API endpoints must NOT allow __path to jump to a different endpoint.
        const directEndpoint = forwardedRequest(new Request('https://rack.example/api/me?__path=/api/patches'), null);
        expect(directEndpoint.url).toBe('https://rack.example/api/me');
    });

    it('enforces withConfigured, withSameOrigin, withCronSecret, withSession, withJsonBody, and withEmptyBody', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            let enabled = false;
            const pipeline = compose(
                async (_req, ctx) => json({ user: ctx.user.id, name: ctx.body.name }),
                withErrorBoundary({ label: 'test' }),
                withConfigured(() => enabled, 'Offline'),
                withSameOrigin('https://rack.example'),
                withSession(async req => req.headers.get('x-user') ? { id: req.headers.get('x-user') } : null, { required: true }),
                withJsonBody()
            );

            const disabledRes = await pipeline(new Request('https://rack.example/api/patches', { method: 'POST' }));
            expect(disabledRes.status).toBe(503);
            expect((await disabledRes.json()).error).toEqual({ code: 'cloud_not_configured', message: 'Offline' });

            enabled = true;
            const badOrigin = await pipeline(new Request('https://rack.example/api/patches', {
                method: 'POST',
                headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
                body: '{"name":"x"}'
            }));
            expect(badOrigin.status).toBe(403);

            const noUser = await pipeline(new Request('https://rack.example/api/patches', {
                method: 'POST',
                headers: { origin: 'https://rack.example', 'content-type': 'application/json' },
                body: '{"name":"x"}'
            }));
            expect(noUser.status).toBe(401);

            const badType = await pipeline(new Request('https://rack.example/api/patches', {
                method: 'POST',
                headers: { origin: 'https://rack.example', 'x-user': 'u1', 'content-type': 'text/plain' },
                body: 'hi'
            }));
            expect(badType.status).toBe(415);

            const ok = await pipeline(new Request('https://rack.example/api/patches', {
                method: 'POST',
                headers: { origin: 'https://rack.example', 'x-user': 'u1', 'content-type': 'application/json' },
                body: '{"name":"Bassline"}'
            }));
            expect(ok.status).toBe(200);
            expect(await ok.json()).toEqual({ user: 'u1', name: 'Bassline' });

            const cron = compose(
                async () => json({ cleaned: true }),
                withErrorBoundary({ label: 'cron' }),
                withCronSecret('secret-token-value'),
                withEmptyBody()
            );
            expect((await cron(new Request('https://rack.example/api/internal/cleanup-previews'))).status).toBe(401);
            expect((await cron(new Request('https://rack.example/api/internal/cleanup-previews', {
                method: 'POST',
                headers: { authorization: 'Bearer secret-token-value' },
                body: 'unexpected'
            }))).status).toBe(413);
            expect((await cron(new Request('https://rack.example/api/internal/cleanup-previews', {
                headers: { authorization: 'Bearer secret-token-value' }
            }))).status).toBe(200);

            // Unexpected errors are caught, logged without query strings, and mapped to 503.
            const crashing = compose(
                async () => { throw new Error('db connection dropped'); },
                withErrorBoundary({ label: 'crash-test', unavailableMessage: 'Try later.' }),
                withForwardedRoute()
            );
            const crashed = await crashing(new Request('https://rack.example/api/auth?__path=/api/auth/session&token=secret-query'));
            expect(crashed.status).toBe(503);
            expect((await crashed.json()).error).toEqual({ code: 'service_unavailable', message: 'Try later.' });
            expect(errorSpy).toHaveBeenCalledWith('crash-test', expect.objectContaining({
                method: 'GET',
                path: '/api/auth/session',
                name: 'Error'
            }));
        } finally {
            errorSpy.mockRestore();
        }
    });

    it('detects Better Auth session cookies accurately so anonymous traffic skips auth lookups', () => {
        expect(hasSessionCookie(new Request('https://rack.example/api/me'))).toBe(false);
        expect(hasSessionCookie(new Request('https://rack.example/api/me', { headers: { cookie: 'theme=dark; foo=bar' } }))).toBe(false);
        expect(hasSessionCookie(new Request('https://rack.example/api/me', { headers: { cookie: 'better-auth.session_token=abc123' } }))).toBe(true);
        expect(hasSessionCookie(new Request('https://rack.example/api/me', { headers: { cookie: 'theme=dark; __Secure-better-auth.session_token=xyz' } }))).toBe(true);
    });
});

describe('Fluid Compute concurrency and cross-request isolation', () => {
    it('never leaks user sessions, request bodies, or errors across concurrent and follow-up requests', async () => {
        const store = new MemoryStore();
        const images = new MemoryImageStore();
        const users = {
            alice: { id: 'user-alice', name: 'Alice' },
            bob: { id: 'user-bob', name: 'Bob' }
        };
        const service = createPatchService({ store, imageStore: images });
        const alicePatch = await service.create(users.alice, { requestId: ulid(), name: 'Alice Secret', state: sampleState(), visibility: 'private' });
        const bobPatch = await service.create(users.bob, { requestId: ulid(), name: 'Bob Secret', state: sampleState(), visibility: 'private' });

        // Simulate realistic async auth latency so requests interleave in the same Fluid Compute instance.
        const handler = createHandler({
            store,
            imageStore: images,
            service,
            baseUrl: 'https://rack.example',
            authenticate: async req => {
                const delay = Number(req.headers.get('x-delay-ms') || 0);
                if (delay) await new Promise(resolveDelay => setTimeout(resolveDelay, delay));
                return users[req.headers.get('x-test-user')] || null;
            }
        });

        const calls = [];
        for (let i = 0; i < 10; i++) {
            calls.push(
                handler(new Request(`https://rack.example/api/patches/${alicePatch.id}`, {
                    headers: { 'x-test-user': 'alice', 'x-delay-ms': '15' }
                })).then(async r => ({ kind: 'alice-own', status: r.status, body: await r.json() })),
                handler(new Request(`https://rack.example/api/patches/${alicePatch.id}`, {
                    headers: { 'x-test-user': 'bob', 'x-delay-ms': '1' }
                })).then(async r => ({ kind: 'bob-on-alice', status: r.status, body: await r.json() })),
                handler(new Request(`https://rack.example/api/patches/${bobPatch.id}`, {
                    headers: { 'x-test-user': 'bob', 'x-delay-ms': '2' }
                })).then(async r => ({ kind: 'bob-own', status: r.status, body: await r.json() })),
                handler(new Request('https://rack.example/api/me', {
                    headers: { 'x-delay-ms': '5' }
                })).then(async r => ({ kind: 'anon-me', status: r.status, body: await r.json() })),
                handler(new Request('https://rack.example/api/me', {
                    method: 'PATCH',
                    headers: { origin: 'https://rack.example', 'content-type': 'application/json', 'x-test-user': 'alice' },
                    body: '{not-valid-json'
                })).then(async r => ({ kind: 'bad-json', status: r.status, body: await r.json() }))
            );
        }

        const results = await Promise.all(calls);
        for (const result of results) {
            if (result.kind === 'alice-own') {
                expect(result.status).toBe(200);
                expect(result.body.name).toBe('Alice Secret');
            } else if (result.kind === 'bob-on-alice') {
                expect(result.status).toBe(404);
                expect(result.body.error.code).toBe('not_found');
            } else if (result.kind === 'bob-own') {
                expect(result.status).toBe(200);
                expect(result.body.name).toBe('Bob Secret');
            } else if (result.kind === 'anon-me') {
                expect(result.status).toBe(200);
                expect(result.body.user).toBeNull();
            } else if (result.kind === 'bad-json') {
                expect(result.status).toBe(400);
                expect(result.body.error.code).toBe('invalid_json');
            }
        }

        const followUp = await handler(new Request('https://rack.example/api/me', {
            method: 'PATCH',
            headers: { origin: 'https://rack.example', 'content-type': 'application/json', 'x-test-user': 'bob' },
            body: JSON.stringify({ name: 'Bob Synth' })
        }));
        expect(followUp.status).toBe(200);
        expect((await followUp.json()).user).toEqual({ id: 'user-bob', name: 'Bob Synth' });
    });

    it('rechecks image authorization per request even when immutable bytes are warm in the Fluid Compute cache', async () => {
        const store = new MemoryStore();
        const images = new MemoryImageStore();
        const alice = { id: 'user-alice', name: 'Alice' };
        const bob = { id: 'user-bob', name: 'Bob' };
        const previewId = ulid();
        const patchId = ulid();
        const key = `rack-previews/${previewId}/thumbnail.webp`;
        await images.put(key, Buffer.from('fake-webp-bytes'), { contentType: 'image/webp' });
        await store.transaction(async tx => {
            await tx.putPreview({
                id: previewId,
                ownerId: alice.id,
                stateHash: 'hash-1',
                createdAt: '2026-11-13T12:00:00.000Z',
                rendererVersion: 'rack-v1',
                theme: 'industrial',
                bytes: 15,
                checked: true,
                variants: { thumbnail: { key, bytes: 15, width: 100, height: 100, contentType: 'image/webp' } }
            });
            await tx.putPatch({
                id: patchId,
                ownerId: alice.id,
                name: 'Private Patch',
                description: '',
                authorName: 'Alice',
                state: sampleState(),
                stateHash: 'hash-1',
                stateBytes: 100,
                revision: 1,
                visibility: 'private',
                previewId,
                hasDarkPreview: false,
                previewChecked: true,
                previewVersions: {},
                createdAt: '2026-11-13T12:00:00.000Z',
                updatedAt: '2026-11-13T12:00:00.000Z',
                publishedAt: null,
                requestId: ulid(),
                requestHash: 'req-1',
                parentId: null,
                parentRevision: null,
                rootId: patchId,
                originalCreatorId: alice.id,
                originalCreatorName: 'Alice',
                parentCreatorId: null,
                parentCreatorName: null,
                savedAfterCopyAt: null,
                requiresSaveBeforePublish: false
            });
        });

        const imageService = createImageService({ store, imageStore: images });
        const entry = vercelHandler(
            route({
                'GET|HEAD /patches/:id/images/:previewId/:variant(variant)(.png)?': [
                    withConfigured(true),
                    withSession(async req => ({ alice, bob })[req.headers.get('x-test-user')] || null),
                    createImageHandler(async () => imageService)
                ]
            }, { notFoundOnMethodMismatch: true }),
            { functionPaths: new Set(['/api/images']) }
        );

        const url = `https://rack.example/api/images?__path=/patches/${patchId}/images/${previewId}/thumbnail`;
        const aliceRes = await entry.fetch(new Request(url, { headers: { 'x-test-user': 'alice' } }));
        expect(aliceRes.status).toBe(200);
        expect(aliceRes.headers.get('cross-origin-resource-policy')).toBe('same-origin');
        expect(Buffer.from(await aliceRes.arrayBuffer()).toString()).toBe('fake-webp-bytes');

        const [bobRes, anonRes] = await Promise.all([
            entry.fetch(new Request(url, { headers: { 'x-test-user': 'bob' } })),
            entry.fetch(new Request(url))
        ]);
        expect(bobRes.status).toBe(404);
        expect(anonRes.status).toBe(404);
    });

    it('keeps public SSR read routes strictly anonymous even when a session cookie is sent', async () => {
        const store = new MemoryStore();
        const alice = { id: 'user-alice', name: 'Alice' };
        const writeService = createPatchService({ store });
        const privatePatch = await writeService.create(alice, {
            requestId: ulid(),
            name: 'Private Only',
            state: sampleState(),
            visibility: 'private'
        });

        const readService = createPatchReadService({ store });
        const publicApi = createPublicReadApi({ enabled: true, getService: async () => readService });

        const withCookie = new Request(`https://rack.example/api/patches/${privatePatch.id}?view=summary`, {
            headers: { cookie: 'better-auth.session_token=alice-secret-session' }
        });
        expect((await publicApi(withCookie)).status).toBe(404);

        const listRes = await publicApi(new Request('https://rack.example/api/public-patches', {
            headers: { cookie: 'better-auth.session_token=alice-secret-session' }
        }));
        expect(listRes.status).toBe(200);
        expect((await listRes.json()).patches).toEqual([]);
    });
});

describe('Vercel Hobby-safe function isolation and routing contract', () => {
    it('enforces strict per-function route boundaries and rejects invalid rewrite parameters on every entry point', async () => {
        const validId = ulid();
        const otherId = ulid();
        const entries = [
            { fn: apiConfig, path: '/api/config' },
            { fn: apiMe, path: '/api/me' },
            { fn: apiPublicPatches, path: '/api/public-patches' },
            { fn: apiPatchPreviews, path: '/api/patch-previews' },
            { fn: apiPatchesIndex, path: '/api/patches' },
            { fn: apiPatchById, path: `/api/patches/${validId}` },
            { fn: apiPatchPreviewsBackfill, path: `/api/patches/${validId}/previews` },
            { fn: apiAuth, path: '/api/auth' },
            { fn: apiCleanupPreviews, path: '/api/internal/cleanup-previews' },
            { fn: apiImages, path: '/api/images' },
            { fn: apiSite, path: '/api/site' }
        ];

        for (const { fn, path } of entries) {
            const bad = await fn.fetch(new Request(`https://rack.example${path}?__path=https://attacker.example`));
            expect(bad.status).toBe(400);
            expect((await bad.json()).error.code).toBe('invalid_route');
        }

        // Cross-function boundary checks
        expect((await apiConfig.fetch(new Request('https://rack.example/api/config', { method: 'POST' }))).status).toBe(405);
        expect((await apiPatchesIndex.fetch(new Request('https://rack.example/api/auth/get-session'))).status).toBe(404);
        expect((await apiPatchById.fetch(new Request(`https://rack.example/api/patches/${validId}/previews`, { method: 'POST' }))).status).toBe(404);
        // Rewriting across different patch IDs on api/patches/[id] is rejected (stays on validId, so POST is 405, not copy on otherId)
        expect((await apiPatchById.fetch(new Request(`https://rack.example/api/patches/${validId}?__path=/api/patches/${otherId}/copies`, { method: 'POST' }))).status).toBe(405);
        expect((await apiImages.fetch(new Request('https://rack.example/api/images?__path=/api/patches'))).status).toBe(404);
        expect((await apiAuth.fetch(new Request('https://rack.example/api/auth?__path=/api/patches'))).status).toBe(404);
        expect((await apiPatchPreviewsBackfill.fetch(new Request('https://rack.example/api/patches'))).status).toBe(404);
        expect((await apiSite.fetch(new Request('https://rack.example/api/site?__path=/api/patches'))).status).toBe(404);
    });

    it('declares 11 Hobby-safe Vercel functions and explicit non-catch-all rewrites in vercel.json', async () => {
        const config = JSON.parse(await readFile(resolve(ROOT, 'vercel.json'), 'utf8'));
        const functionKeys = Object.keys(config.functions).sort();
        expect(functionKeys).toEqual([
            'api/auth.js',
            'api/config.js',
            'api/images.js',
            'api/internal/cleanup-previews.js',
            'api/me.js',
            'api/patch-previews.js',
            'api/patches/[id]/index.js',
            'api/patches/[id]/previews.js',
            'api/patches/index.js',
            'api/public-patches.js',
            'api/site.js'
        ]);
        expect(functionKeys.length).toBeLessThanOrEqual(12);

        // Only api/patches/[id]/previews.js bundles Chromium.
        expect(config.functions['api/patches/[id]/previews.js'].includeFiles).toContain('@sparticuz/chromium');
        for (const key of functionKeys.filter(k => k !== 'api/patches/[id]/previews.js')) {
            expect(config.functions[key].includeFiles || '').not.toContain('chromium');
        }
        // Only api/site.js bundles SvelteKit server output.
        expect(config.functions['api/site.js'].includeFiles).toContain('web/.generated');
        for (const key of functionKeys.filter(k => k !== 'api/site.js')) {
            expect(config.functions[key].includeFiles || '').not.toContain('web/.generated');
        }
        // No catch-all /api/:path* rewrite needed when api/ owns routes directly.
        expect(config.rewrites.some(r => r.source === '/api/:path*')).toBe(false);
    });

    it('keeps heavy dependencies statically unreachable from lightweight Vercel functions', async () => {
        const graphs = Object.fromEntries(await Promise.all([
            'api/config.js',
            'api/me.js',
            'api/public-patches.js',
            'api/patch-previews.js',
            'api/patches/index.js',
            'api/patches/[id]/index.js',
            'api/patches/[id]/previews.js',
            'api/auth.js',
            'api/internal/cleanup-previews.js',
            'api/images.js',
            'api/site.js'
        ].map(async file => [file, await collectImportGraph(file)])));

        // api/config.js: zero DB, zero auth, zero sharp, zero 94 synth modules, zero Chromium, zero SvelteKit
        expect(graphs['api/config.js'].packages).not.toContain('pg');
        expect(graphs['api/config.js'].packages).not.toContain('better-auth');
        expect(graphs['api/config.js'].packages).not.toContain('sharp');
        expect(graphs['api/config.js'].files).not.toContain('server/services/validation.js');

        // api/me.js & api/public-patches.js: zero sharp, zero 94 synth modules, zero object storage, zero Chromium
        for (const fn of ['api/me.js', 'api/public-patches.js']) {
            expect(graphs[fn].packages).not.toContain('sharp');
            expect(graphs[fn].packages).not.toContain('playwright-core');
            expect(graphs[fn].files).not.toContain('server/services/validation.js');
            expect(graphs[fn].files).not.toContain('server/storage/image-storage.js');
            expect(graphs[fn].files).not.toContain('server/rendering/site-handler.js');
        }

        // api/images.js & api/internal/cleanup-previews.js: zero sharp, zero 94 synth modules, zero Chromium
        for (const fn of ['api/images.js', 'api/internal/cleanup-previews.js']) {
            expect(graphs[fn].packages).not.toContain('sharp');
            expect(graphs[fn].packages).not.toContain('playwright-core');
            expect(graphs[fn].files).not.toContain('server/rendering/image-raster.js');
            expect(graphs[fn].files).not.toContain('server/services/validation.js');
            expect(graphs[fn].files).not.toContain('server/services/patch-service.js');
        }
        // cleanup-previews doesn't even touch Better Auth
        expect(graphs['api/internal/cleanup-previews.js'].packages).not.toContain('better-auth');

        // api/auth.js: zero sharp, zero Chromium, zero 94 synth modules, zero object storage, zero SvelteKit
        expect(graphs['api/auth.js'].packages).not.toContain('sharp');
        expect(graphs['api/auth.js'].packages).not.toContain('playwright-core');
        expect(graphs['api/auth.js'].files).not.toContain('server/services/validation.js');
        expect(graphs['api/auth.js'].files).not.toContain('server/storage/image-storage.js');
        expect(graphs['api/auth.js'].files).not.toContain('server/rendering/site-handler.js');

        // api/site.js: zero better-auth, zero sharp, zero Chromium, zero 94 synth modules, zero object storage
        expect(graphs['api/site.js'].packages).not.toContain('better-auth');
        expect(graphs['api/site.js'].packages).not.toContain('sharp');
        expect(graphs['api/site.js'].packages).not.toContain('playwright-core');
        expect(graphs['api/site.js'].files).not.toContain('server/auth/better-auth.js');
        expect(graphs['api/site.js'].files).not.toContain('server/services/validation.js');
        expect(graphs['api/site.js'].files).not.toContain('server/storage/image-storage.js');

        // ONLY api/patches/[id]/previews.js reaches Playwright/Chromium
        for (const [fn, graph] of Object.entries(graphs)) {
            if (fn === 'api/patches/[id]/previews.js') {
                expect(graph.files).toContain('server/rendering/render-patch-previews.js');
            } else {
                expect(graph.files).not.toContain('server/rendering/render-patch-previews.js');
                expect(graph.packages).not.toContain('playwright-core');
                expect(graph.packages).not.toContain('@sparticuz/chromium');
            }
        }
    });
});
