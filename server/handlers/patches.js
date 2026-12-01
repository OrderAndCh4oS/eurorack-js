import { LIMITS } from '../services/primitives.js';
import { json } from '../middleware/fn/error-boundary.js';

export function createListMyPatchesHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        const page = await service.list({
            user: ctx.user,
            publicOnly: false,
            query: ctx.url.searchParams.get('q') || '',
            before: ctx.url.searchParams.get('cursor'),
            sort: ctx.url.searchParams.get('sort') || 'newest',
            period: ctx.url.searchParams.get('period') || 'all',
            limit: Number(ctx.url.searchParams.get('limit') || LIMITS.pageSize)
        });
        return json(page);
    };
}

export function createCreatePatchHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.create(ctx.user, ctx.body), 201);
    };
}

export function createGetPatchHandler(getService, { anonymous = false } = {}) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.get(ctx.params.id, anonymous ? null : ctx.user, {
            includeState: ctx.url.searchParams.get('view') !== 'summary'
        }));
    };
}

export function createUpdatePatchHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.update(ctx.user, ctx.params.id, ctx.body));
    };
}

export function createDeletePatchHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.remove(ctx.user, ctx.params.id, ctx.body));
    };
}

export function createVisibilityHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.setVisibility(ctx.user, ctx.params.id, ctx.body));
    };
}

export function createLikeHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.like(ctx.user, ctx.params.id, ctx.body.liked));
    };
}

export function createCopyHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json(await service.copy(ctx.user, ctx.params.id, ctx.body), 201);
    };
}
