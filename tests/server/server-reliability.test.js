// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createLocalJWKSet } from 'jose';
import sharp from 'sharp';
import { ulid } from 'ulid';
import { authOptions } from '../../server/auth/better-auth.js';
import { createHandler } from '../../server/handlers/dev-handler.js';
import { createS3ImageStore } from '../../server/storage/image-storage.js';
import { MemoryStore } from '../../server/storage/memory-store.js';
import { createNeonEmailHandler } from '../../server/auth/neon-auth-email.js';
import { neonMagicLink } from '../../server/auth/neon-magic-link.js';
import { createPatchService } from '../../server/services/patch-service.js';
import { PostgresStore } from '../../server/storage/postgres-store.js';
import { LIMITS } from '../../server/services/validation.js';

const origin = 'https://rack.example';
const validState = {
    version: 3,
    plugins: { core: 1 },
    modules: [{ id: 'vco1', type: 'vco', row: 1, index: 0 }],
    params: { vco1: { coarse: 0.5 } },
    cables: [],
    midiMappings: {}
};

async function rackPng() {
    return sharp({ create: { width: 120, height: 80, channels: 4, background: { r: 24, g: 26, b: 22, alpha: 1 } } })
        .composite([{ input: await sharp({ create: { width: 60, height: 40, channels: 4, background: { r: 235, g: 225, b: 205, alpha: 1 } } }).png().toBuffer(), left: 20, top: 20 }])
        .png().toBuffer();
}

function fakeImageStore() {
    const map = new Map();
    return {
        map,
        async put(key, body) { map.set(key, Buffer.from(body)); },
        async get(key) {
            if (!map.has(key)) throw new Error('missing object');
            return map.get(key);
        },
        async delete(key) { map.delete(key); }
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('server reliability, bounds, and failure paths', () => {
    it('configures Better Auth trusted proxy IP headers for per-client rate limiting', () => {
        const opts = authOptions({}, {
            APP_URL: origin,
            BETTER_AUTH_SECRET: '0123456789abcdef0123456789abcdef'
        });
        expect(opts.advanced.ipAddress.ipAddressHeaders).toEqual([
            'x-vercel-forwarded-for',
            'x-real-ip',
            'x-forwarded-for'
        ]);
    });

    it('catches async authHandler rejections and sanitizes unexpected store failures', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const store = new MemoryStore();
        vi.spyOn(store, 'readTransaction').mockRejectedValueOnce(Object.assign(new Error('postgres://secret:pass@db.internal/app'), { code: 'ECONNREFUSED' }));
        const handler = createHandler({
            store,
            baseUrl: origin,
            authHandler: async () => { throw new Error('auth backend down'); }
        });

        const authRes = await handler(new Request(`${origin}/api/auth/session`));
        expect(authRes.status).toBe(503);
        expect(await authRes.json()).toMatchObject({ error: { code: 'service_unavailable' } });

        const listRes = await handler(new Request(`${origin}/api/public-patches?q=secret_token`));
        expect(listRes.status).toBe(503);
        const body = await listRes.text();
        expect(body).not.toContain('postgres://');
        expect(body).not.toContain('secret:pass');
        expect(errorSpy).toHaveBeenCalledWith('Cloud patch request failed', expect.objectContaining({
            method: 'GET',
            path: '/api/public-patches',
            code: 'ECONNREFUSED'
        }));
    });

    it('rejects bad content types, malformed JSON, unsupported methods, cross-site mutations, and deeply nested bodies at the HTTP boundary', async () => {
        const user = { id: 'user-1', name: 'Maker' };
        const handler = createHandler({
            store: new MemoryStore(),
            baseUrl: origin,
            authenticate: async () => user
        });
        const patchId = ulid();

        const wrongType = await handler(new Request(`${origin}/api/patches`, {
            method: 'POST',
            headers: { origin, 'content-type': 'text/plain' },
            body: '{}'
        }));
        expect(wrongType.status).toBe(415);

        const badJson = await handler(new Request(`${origin}/api/patches`, {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: '{bad'
        }));
        expect(badJson.status).toBe(400);
        expect((await badJson.json()).error.code).toBe('invalid_json');

        const crossSite = await handler(new Request(`${origin}/api/patches`, {
            method: 'POST',
            headers: { origin, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
            body: '{}'
        }));
        expect(crossSite.status).toBe(403);

        const wrongMethod = await handler(new Request(`${origin}/api/patches/${patchId}`, {
            method: 'PATCH',
            headers: { origin }
        }));
        expect(wrongMethod.status).toBe(405);

        let deep = { leaf: 1 };
        for (let i = 0; i < 40; i++) deep = { nested: deep };
        const deepRes = await handler(new Request(`${origin}/api/patches`, {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: ulid(), name: 'Deep', state: validState, extra: deep })
        }));
        expect(deepRes.status).toBe(400);
    });

    it('routes HTTP PUT/DELETE/visibility/like/copy mutations through createHandler', async () => {
        let currentUser = { id: 'alice', name: 'Alice' };
        const imageStore = fakeImageStore();
        const png = await rackPng();
        const handler = createHandler({
            store: new MemoryStore(),
            imageStore,
            baseUrl: origin,
            authenticate: async () => currentUser
        });
        const form = new FormData();
        form.set('image', new Blob([png], { type: 'image/png' }), 'light.png');
        form.set('darkImage', new Blob([png], { type: 'image/png' }), 'dark.png');
        form.set('state', JSON.stringify(validState));
        const previewRes = await handler(new Request(`${origin}/api/patch-previews`, {
            method: 'POST', headers: { origin }, body: form
        }));
        expect(previewRes.status).toBe(201);
        const preview = await previewRes.json();

        const createdRes = await handler(new Request(`${origin}/api/patches`, {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: ulid(), name: 'Start', state: validState, previewId: preview.id, visibility: 'public' })
        }));
        expect(createdRes.status).toBe(201);
        const created = await createdRes.json();

        const updatedRes = await handler(new Request(`${origin}/api/patches/${created.id}`, {
            method: 'PUT',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ expectedRevision: created.revision, name: 'Renamed', state: validState })
        }));
        expect(updatedRes.status).toBe(200);
        const updated = await updatedRes.json();
        expect(updated.revision).toBe(2);

        currentUser = { id: 'bob', name: 'Bob' };
        const likeRes = await handler(new Request(`${origin}/api/patches/${created.id}/like`, {
            method: 'PUT',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ liked: true })
        }));
        expect(likeRes.status).toBe(200);
        expect(await likeRes.json()).toEqual({ likeCount: 1, likedByMe: true });

        const copyRes = await handler(new Request(`${origin}/api/patches/${created.id}/copies`, {
            method: 'POST',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ requestId: ulid(), expectedRevision: updated.revision, name: 'Bob Copy' })
        }));
        expect(copyRes.status).toBe(201);

        currentUser = { id: 'alice', name: 'Alice' };
        const visRes = await handler(new Request(`${origin}/api/patches/${created.id}/visibility`, {
            method: 'PUT',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ expectedRevision: updated.revision, visibility: 'private' })
        }));
        expect(visRes.status).toBe(200);
        const hidden = await visRes.json();

        const delRes = await handler(new Request(`${origin}/api/patches/${created.id}`, {
            method: 'DELETE',
            headers: { origin, 'content-type': 'application/json' },
            body: JSON.stringify({ expectedRevision: hidden.revision })
        }));
        expect(delRes.status).toBe(200);
        expect(await delRes.json()).toEqual({ deleted: true });
    });

    it('rate-limits POST /api/patches/:id/previews per client IP and hides owner quota errors from viewers', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const store = new MemoryStore();
        const imageStore = fakeImageStore();
        const png = await rackPng();
        let nowMs = Date.parse('2026-12-01T00:00:00Z');
        const service = createPatchService({
            store,
            imageStore,
            now: () => new Date(nowMs),
            renderPreviews: async () => ({ light: png, dark: png })
        });
        const alice = { id: 'alice', name: 'Alice' };
        const uploaded = await service.uploadPreview(alice, { state: validState }, png);
        const created = await service.create(alice, {
            requestId: ulid(), name: 'Public', state: validState, previewId: uploaded.id, visibility: 'public'
        });

        // Exhaust Alice's image quota artificially so anonymous viewer hits quota check
        const rawPreview = await store.getPreview(uploaded.id);
        await store.putPreview({ ...rawPreview, bytes: LIMITS.accountImageBytes });
        await expect(service.ensurePreviews(null, created.id, { rateKey: 'ip:198.51.100.1' }))
            .rejects.toMatchObject({ status: 503, code: 'image_unavailable' });
        await store.putPreview(rawPreview);

        // Rate-limit anonymous preview render claims from one IP across distinct patches
        let rateClock = Date.parse('2026-12-01T00:00:00Z');
        const failingService = createPatchService({
            store: new MemoryStore(),
            imageStore: fakeImageStore(),
            now: () => new Date(rateClock),
            renderPreviews: async () => { throw new Error('render boom'); }
        });
        const handler = createHandler({ service: failingService, baseUrl: origin });
        const patches = [];
        for (let i = 0; i < 13; i++) {
            if (i === 10) rateClock += 61000;
            const preview = await failingService.uploadPreview(alice, { state: validState }, png);
            patches.push(await failingService.create(alice, {
                requestId: ulid(), name: `Patch ${i}`, state: validState, previewId: preview.id, visibility: 'public'
            }));
        }
        rateClock += 61000;
        let limited;
        for (const p of patches) {
            limited = await handler(new Request(`${origin}/api/patches/${p.id}/previews`, {
                method: 'POST',
                headers: { origin, 'x-vercel-forwarded-for': '203.0.113.42' }
            }));
        }
        expect(limited.status).toBe(429);
        expect(errorSpy).toHaveBeenCalled();
    });

    it('preserves original error if preview cooldown transaction fails and prunes stale rate limits during cleanup', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const store = new MemoryStore();
        const imageStore = fakeImageStore();
        const png = await rackPng();
        let nowMs = Date.parse('2026-12-02T00:00:00Z');
        const service = createPatchService({
            store,
            imageStore,
            now: () => new Date(nowMs),
            renderPreviews: async () => { throw new Error('renderer exploded'); }
        });
        const alice = { id: 'alice', name: 'Alice' };
        const uploaded = await service.uploadPreview(alice, { state: validState }, png);
        const patch = await service.create(alice, {
            requestId: ulid(), name: 'Broken render', state: validState, previewId: uploaded.id, visibility: 'public'
        });

        const origTx = store.transaction.bind(store);
        let calls = 0;
        vi.spyOn(store, 'transaction').mockImplementation(async work => {
            calls += 1;
            if (calls === 2) throw new Error('db lost during cooldown');
            return origTx(work);
        });
        await expect(service.ensurePreviews(alice, patch.id)).rejects.toThrow('renderer exploded');
        vi.restoreAllMocks();

        // Populate an old rate bucket and confirm cleanupPreviews prunes it
        const oldBucket = Math.floor(nowMs / 60000) - 2000;
        await store.consumeRate('write:alice', oldBucket, 30);
        expect(store.data.rates.size).toBeGreaterThan(0);
        await service.cleanupPreviews();
        expect([...store.data.rates.keys()].some(key => key.endsWith(`:${oldBucket}`))).toBe(false);
    });

    it('keeps PostgresStore readTransaction lock-free, blocks nested transactions, and destroys broken clients on rollback failure', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const queries = [];
        const released = [];
        let failRollback = false;
        const fakeClient = {
            async query(sql) {
                queries.push(sql);
                if (sql === 'ROLLBACK' && failRollback) throw new Error('socket closed');
                return { rows: [] };
            },
            release(err) { released.push(err); }
        };
        const store = new PostgresStore({ async connect() { return fakeClient; } });

        await store.readTransaction(async tx => {
            await expect(tx.transaction(async () => {})).rejects.toThrow('Nested database transactions are not supported');
        });
        expect(queries).toEqual(['BEGIN READ ONLY', 'COMMIT']);
        expect(released).toEqual([undefined]);

        queries.length = 0;
        released.length = 0;
        failRollback = true;
        await expect(store.transaction(async () => { throw new Error('primary failure'); }))
            .rejects.toThrow('primary failure');
        expect(queries).toContain('SELECT pg_advisory_xact_lock(716335822)');
        expect(released[0]).toBeInstanceOf(Error);
        expect(released[0].message).toBe('socket closed');
    });

    it('enforces abort signals and response byte limits on createS3ImageStore', async () => {
        const sent = [];
        const oversized = new Uint8Array(LIMITS.imageBytes + 1);
        const fakeClient = {
            async send(command, options) {
                sent.push({ command, options });
                if (command.constructor.name === 'GetObjectCommand') {
                    return {
                        ContentLength: 10,
                        Body: { transformToWebStream: () => new Blob([oversized]).stream() }
                    };
                }
                return {};
            }
        };
        const s3 = await createS3ImageStore({
            S3_ENDPOINT: 'https://s3.example.com',
            S3_BUCKET: 'racks',
            S3_ACCESS_KEY_ID: 'key',
            S3_SECRET_ACCESS_KEY: 'secret'
        }, fakeClient);
        await s3.put('rack-previews/test/full.png', Buffer.from('ok'));
        expect(sent[0].options.abortSignal).toBeInstanceOf(AbortSignal);
        await expect(s3.get('rack-previews/test/full.png')).rejects.toMatchObject({ status: 503, code: 'image_unavailable' });
        await s3.delete('rack-previews/test/full.png');
        expect(sent[2].options.abortSignal).toBeInstanceOf(AbortSignal);
    });

    it('returns 400 on malformed signed email webhook JSON and 502 on Resend network failure', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { privateKey, publicKey } = generateKeyPairSync('ed25519');
        const kid = 'k1';
        const keys = createLocalJWKSet({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA' }] });
        const neonUrl = 'https://ep-test.neonauth.example/neondb/auth';
        const handler = createNeonEmailHandler({ neonUrl, apiKey: 'rk', from: 'Eurorack <a@b.c>' }, origin, keys);

        const signedHeaders = body => {
            const ts = String(Date.now());
            const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', kid })).toString('base64url');
            const payload = Buffer.from(`${ts}.${body.toString('base64url')}`).toString('base64url');
            const mac = sign(null, Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
            return new Headers({ 'x-neon-timestamp': ts, 'x-neon-signature': `${header}..${mac}`, 'x-neon-signature-kid': kid });
        };

        const badBody = Buffer.from('{not json');
        await expect(handler(signedHeaders(badBody), badBody)).rejects.toMatchObject({ status: 400, code: 'invalid_email_event' });

        vi.stubGlobal('fetch', async () => { throw new TypeError('network down'); });
        const validEvent = Buffer.from(JSON.stringify({
            event_id: 'evt-1',
            event_type: 'send.magic_link',
            user: { email: 'user@example.org' },
            event_data: { link_type: 'sign-in', token: 'tok', link_url: `${neonUrl}/magic-link/verify?token=tok` }
        }));
        await expect(handler(signedHeaders(validEvent), validEvent)).rejects.toMatchObject({ status: 502, code: 'email_delivery_failed' });
    });

    it('returns 503 instead of 400 when Neon magic-link verification returns invalid JSON', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.stubGlobal('fetch', async () => new Response('not-json', { status: 200 }));
        const plugin = neonMagicLink('https://ep-test.neonauth.example/neondb/auth', origin);
        const ctx = { body: { token: 'abc' }, json: value => value };
        await expect(plugin.endpoints.confirmEmailLink(ctx)).rejects.toMatchObject({ status: 'SERVICE_UNAVAILABLE' });
    });
});
