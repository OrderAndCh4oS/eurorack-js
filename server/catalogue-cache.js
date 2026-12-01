import { createHash } from 'node:crypto';

const CURSOR_WINDOW_MS = 60_000;

// Fresh first pages always query at the current time. An unchanged browser
// page can continue its existing pagination snapshot within the same minute.
// The delivered cursor keeps its exact timestamp, filter context and boundary.
function validatorBody(body, page, url) {
    if (!page.nextCursor || url.searchParams.get('cursor')) return body;
    const cursor = JSON.parse(Buffer.from(page.nextCursor, 'base64url').toString('utf8'));
    const window = Math.floor(Date.parse(cursor.asOf) / CURSOR_WINDOW_MS);
    const boundary = { ...cursor, asOf: window };
    const token = Buffer.from(JSON.stringify(boundary)).toString('base64url');
    // Only normalized cursor fields and generated navigation hrefs are eligible.
    // Authored names and descriptions remain part of the validator byte-for-byte.
    return body.replaceAll(`"nextCursor":"${page.nextCursor}"`, `"nextCursor":"${token}"`)
        .replaceAll(`cursor=${page.nextCursor}" rel="next"`, `cursor=${token}" rel="next"`);
}

export function publicCatalogueResponse(request, body, page, baseHeaders) {
    const url = new URL(request.url);
    const digest = createHash('sha256').update(url.pathname + url.search).update('\0')
        .update(validatorBody(body, page, url)).digest('base64url');
    const tag = '"' + digest + '"';
    const headers = new Headers(baseHeaders);
    headers.set('ETag', 'W/' + tag);
    const anonymousFirstPage = url.pathname === '/patches' && !url.search && headers.get('content-type')?.startsWith('text/html');
    headers.set('Cache-Control', anonymousFirstPage
        ? 'private, max-age=0, stale-while-revalidate=60'
        : 'private, no-cache, max-age=0, must-revalidate');
    const matched = request.headers.get('if-none-match')?.split(',').some(value => {
        const candidate = value.trim();
        return candidate === '*' || candidate.replace(/^W\//, '') === tag;
    });
    return new Response(matched || request.method === 'HEAD' ? null : body, { status: matched ? 304 : 200, headers });
}
