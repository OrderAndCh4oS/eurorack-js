// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { GET } from '../../web/src/routes/sitemap-patches.xml/+server.js';

const siteOrigin = 'https://rack.example';
const request = () => new Request('http://preview.example/sitemap-patches.xml', {
    headers: { cookie: 'session=owner', authorization: 'Bearer private' }
});

it('reads all public sitemap pages anonymously and uses the canonical origin', async () => {
    const ids = ['01K00000000000000000000000', '01K00000000000000000000001'];
    const patchApi = vi.fn(async req => {
        expect(req.headers.has('cookie') || req.headers.has('authorization')).toBe(false);
        const url = new URL(req.url);
        expect(url.origin + url.pathname).toBe(siteOrigin + '/api/public-patches');
        expect(url.searchParams.get('limit')).toBe('50');
        const cursor = url.searchParams.get('cursor');
        expect(cursor).toBe(patchApi.mock.calls.length === 1 ? null : 'page-2');
        return Response.json({ patches: [{ id: ids[cursor ? 1 : 0] }], nextCursor: cursor ? null : 'page-2' });
    });
    const result = await GET({ request: request(), locals: { siteOrigin, patchApi } });
    expect(result.status).toBe(200);
    expect(result.headers.get('Content-Type')).toBe('application/xml; charset=utf-8');
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(result.headers.get('Vercel-CDN-Cache-Control')).toBe('no-store');
    const urls = [...(await result.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
    expect(urls).toEqual(ids.map(id => siteOrigin + '/patches/' + id));
    expect(patchApi).toHaveBeenCalledTimes(2);
});

it('returns a retryable service error if a later page of public patches is unavailable', async () => {
    const patchApi = vi.fn()
        .mockResolvedValueOnce(Response.json({ patches: [{ id: '01K00000000000000000000000' }], nextCursor: 'page-2' }))
        .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const result = await GET({ request: request(), locals: { siteOrigin, patchApi } });
    expect(result.status).toBe(503);
    expect(result.headers.get('Cache-Control')).toContain('no-store');
    expect(Number(result.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await result.text()).not.toContain('<urlset');
    expect(patchApi).toHaveBeenCalledTimes(2);
});
