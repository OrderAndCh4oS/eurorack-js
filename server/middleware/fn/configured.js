import { HttpError } from '../../services/primitives.js';

export function withConfigured(getEnabled, fallbackMessage = 'Account saving is unavailable. Try again later.') {
    return async (_request, ctx, next) => {
        const enabled = typeof getEnabled === 'function' ? getEnabled(ctx) : getEnabled;
        if (!enabled) {
            const message = typeof fallbackMessage === 'function' ? fallbackMessage(ctx) : fallbackMessage;
            throw new HttpError(503, 'cloud_not_configured', ctx.configurationMessage || message || 'Account saving is unavailable. Try again later.');
        }
        return next();
    };
}
