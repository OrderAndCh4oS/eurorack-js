import { urlSet } from '../../../../server/rendering/sitemaps.js';
import { publicRead } from '#lib/server/patches.js';

const MAX_SITEMAP_URLS = 50000;
const MAX_SITEMAP_PAGES = 1000;
const UNAVAILABLE = () => new Response('Public patches are temporarily unavailable.', {
    status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' }
});

export async function GET({ request, locals }) {
    const paths = [];
    const seenCursors = new Set();
    const query = new URLSearchParams({ limit: '50' });
    let cursor;
    for (let pageCount = 0; pageCount < MAX_SITEMAP_PAGES && paths.length < MAX_SITEMAP_URLS; pageCount++) {
        if (cursor) {
            if (seenCursors.has(cursor)) {
                console.error('Patch sitemap encountered repeated pagination cursor', { pageCount });
                break;
            }
            seenCursors.add(cursor);
            query.set('cursor', cursor);
        }
        let response;
        try {
            response = await publicRead(locals, '/api/public-patches?' + query, request.signal);
        } catch (error) {
            console.error('Patch sitemap upstream read failed', { pageCount, name: error?.name || 'Error' });
            return UNAVAILABLE();
        }
        if (!response.ok) {
            console.error('Patch sitemap upstream returned non-OK status', { pageCount, status: response.status });
            return UNAVAILABLE();
        }
        let page;
        try {
            page = await response.json();
        } catch (error) {
            console.error('Patch sitemap upstream returned invalid JSON', { pageCount, name: error?.name || 'Error' });
            return UNAVAILABLE();
        }
        if (!Array.isArray(page?.patches)) {
            console.error('Patch sitemap upstream returned malformed page', { pageCount });
            return UNAVAILABLE();
        }
        for (const patch of page.patches) {
            if (paths.length >= MAX_SITEMAP_URLS) break;
            paths.push('/patches/' + patch.id);
        }
        cursor = page.nextCursor;
        if (!cursor) break;
    }
    return new Response(urlSet(locals.siteOrigin, paths), { headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'no-store',
        'Vercel-CDN-Cache-Control': 'no-store'
    } });
}
