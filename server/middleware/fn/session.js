import { assert } from '../../services/primitives.js';

export function withSession(authenticate, { required = false } = {}) {
    return async (request, ctx, next) => {
        ctx.user = await authenticate(request, ctx);
        if (required) assert(ctx.user?.id, 'Sign in to continue.', 401, 'sign_in_required');
        return next();
    };
}
