import { urlSet } from '../../../../server/sitemaps.js';
import { publicRead } from '#lib/server/patches.js';

export async function GET({ request, locals }) {
    const paths = [];
    const query = new URLSearchParams({ limit: '50' });
    let cursor;
    do {
        if (cursor) query.set('cursor', cursor);
        const response = await publicRead(locals, '/api/public-patches?' + query, request.signal);
        if (!response.ok) return new Response('Public patches are temporarily unavailable.', {
            status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' }
        });
        const page = await response.json();
        for (const patch of page.patches) paths.push('/patches/' + patch.id);
        cursor = page.nextCursor;
    } while (cursor);
    return new Response(urlSet(locals.siteOrigin, paths), { headers: {
        'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'private, no-store'
    } });
}
