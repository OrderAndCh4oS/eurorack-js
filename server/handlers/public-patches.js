import { LIMITS } from '../services/primitives.js';
import { publicCatalogueResponse } from '../services/catalogue-cache.js';
import { securityHeaders } from '../middleware/fn/error-boundary.js';

export function createPublicPatchesHandler(getService, { anonymous = false } = {}) {
    return async (request, ctx) => {
        const service = await getService();
        const page = await service.list({
            user: anonymous ? null : ctx.user,
            publicOnly: true,
            query: ctx.url.searchParams.get('q') || '',
            before: ctx.url.searchParams.get('cursor'),
            sort: ctx.url.searchParams.get('sort') || 'newest',
            period: ctx.url.searchParams.get('period') || 'all',
            limit: Number(ctx.url.searchParams.get('limit') || LIMITS.pageSize)
        });
        return publicCatalogueResponse(request, JSON.stringify(page), page, {
            ...securityHeaders,
            'Content-Type': 'application/json; charset=utf-8'
        });
    };
}
