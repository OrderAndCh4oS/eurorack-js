import { createHash } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('generated public documentation and module pages revalidate against their final representations', async ({ request }) => {
    const manifest = await request.get('/static-page-manifest.json');
    expect(manifest.ok()).toBe(true);
    expect(manifest.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
    const { pages, demoThumbnails } = await manifest.json();
    expect(Object.keys(pages).slice(0, 3)).toEqual(['/patches/modules', '/docs', '/docs/modules']);
    expect(demoThumbnails.length).toBeGreaterThan(0);
    expect(demoThumbnails.length).toBeLessThanOrEqual(24);
    for (const path of ['/patches/modules', '/docs', '/docs/modules', '/docs/modules/vco']) {
        const response = await request.get(path);
        expect(response.headers()['cache-control']).toBe('public, max-age=0, stale-while-revalidate=86400');
        expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(pages[path]);
        const head = await request.head(path);
        const tag = head.headers().etag;
        expect(tag).toBeTruthy();
        expect(await head.body()).toHaveLength(0);
        const cached = await request.get(path, { headers: { 'if-none-match': tag } });
        expect(cached.status()).toBe(304);
        expect(await cached.body()).toHaveLength(0);
    }
    const cachedManifest = await request.head('/static-page-manifest.json', { headers: { 'if-none-match': manifest.headers().etag } });
    expect(cachedManifest.status()).toBe(304);
    for (const path of ['/patches?view=tests&q=vco', '/patches?view=mine', '/patches/modules?q=vco']) {
        expect((await request.get(path)).headers()['cache-control']).not.toContain('stale-while-revalidate');
    }
});
