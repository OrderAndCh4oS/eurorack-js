import { timingSafeEqual } from 'node:crypto';
import { assert } from '../../services/primitives.js';

export function withCronSecret(getSecret) {
    return async (request, ctx, next) => {
        const secret = typeof getSecret === 'function' ? getSecret(ctx) : getSecret;
        const provided = Buffer.from(request.headers.get('authorization') || '');
        const expected = Buffer.from(`Bearer ${secret || ''}`);
        assert(secret && provided.length === expected.length && timingSafeEqual(provided, expected), 'Unauthorized.', 401, 'unauthorized');
        return next();
    };
}
