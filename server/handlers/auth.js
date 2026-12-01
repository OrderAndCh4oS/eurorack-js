import { HttpError, assert } from '../services/primitives.js';
import { json } from '../middleware/fn/error-boundary.js';
import { boundedBody } from '../middleware/fn/body.js';

export function createBetterAuthHandler(getAuthHandler) {
    return async request => {
        const authHandler = await getAuthHandler?.();
        assert(authHandler, 'Sign-in is unavailable. Try again later.', 503, 'auth_unavailable');
        return await authHandler(request);
    };
}

export function createNeonEmailWebhookHandler(getEmailHandler) {
    return async request => {
        const emailHandler = await getEmailHandler?.();
        if (!emailHandler) throw new HttpError(404, 'not_found', 'Not found.');
        await emailHandler(request.headers, await boundedBody(request, 32768));
        return json({ received: true });
    };
}
