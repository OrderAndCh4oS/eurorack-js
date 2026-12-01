import { json } from '../middleware/fn/error-boundary.js';

export function createGetMeHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json({ configured: true, user: await service.me(ctx.user) });
    };
}

export function createUpdateMeHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        return json({ user: await service.updateProfile(ctx.user, ctx.body) });
    };
}
