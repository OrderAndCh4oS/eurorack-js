import { securityHeaders } from '../middleware/fn/error-boundary.js';

export function createImageHandler(getService) {
    return async (request, ctx) => {
        const service = await getService();
        const { bytes, visibility, contentType, etag, length, notModified } = await service.image(
            ctx.user,
            ctx.params.id,
            ctx.params.previewId,
            ctx.params.variant,
            { includeAccess: true, ifNoneMatch: request.headers.get('if-none-match'), head: ctx.method === 'HEAD' }
        );
        // Public previews must be embeddable by social sites. Private images keep
        // their session checks and same-origin restriction, including after a toggle.
        const publicImage = visibility === 'public';
        return new Response(ctx.method === 'HEAD' || notModified ? null : bytes, {
            status: notModified ? 304 : 200,
            headers: {
                ...securityHeaders,
                // Browser storage is allowed, but every reuse revalidates current
                // visibility. Shared response caches remain disabled above.
                'Cache-Control': 'private, no-cache, max-age=0, must-revalidate',
                ETag: etag,
                'Content-Type': contentType,
                'Content-Disposition': 'inline',
                ...(!notModified ? { 'Content-Length': String(length) } : {}),
                'Cross-Origin-Resource-Policy': publicImage ? 'cross-origin' : 'same-origin',
                ...(publicImage ? { 'Access-Control-Allow-Origin': '*' } : {})
            }
        });
    };
}
