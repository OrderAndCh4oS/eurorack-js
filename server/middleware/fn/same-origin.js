import { assert } from '../../services/primitives.js';

export function withSameOrigin(getOrigin) {
    return async (request, ctx, next) => {
        if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
            const raw = typeof getOrigin === 'function' ? getOrigin(ctx) : getOrigin;
            const origin = new URL(raw || 'http://localhost:3000').origin;
            assert(request.headers.get('origin') === origin, 'Refresh the page and try again.', 403, 'invalid_origin');
            assert(request.headers.get('sec-fetch-site') !== 'cross-site', 'Refresh the page and try again.', 403, 'invalid_origin');
        }
        return next();
    };
}
