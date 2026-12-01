import { route, vercelHandler } from '../server/middleware/index.js';
import { errorSummary } from '../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../server/middleware/fn/configured.js';
import { withSameOrigin } from '../server/middleware/fn/same-origin.js';
import { createBetterAuthHandler, createNeonEmailWebhookHandler } from '../server/handlers/auth.js';
import { getProductionConfig } from '../server/runtime/db.js';
import { getAuth } from '../server/runtime/auth.js';

let emailHandlerPromise;
function getEmailHandler() {
    const config = getProductionConfig();
    if (!config.enabled || !config.emailAuth) return Promise.resolve(null);
    if (!emailHandlerPromise) {
        const pending = (async () => {
            const { createNeonEmailHandler } = await import('../server/auth/neon-auth-email.js');
            return createNeonEmailHandler(config.emailAuth, config.baseUrl);
        })().catch(error => {
            if (emailHandlerPromise === pending) emailHandlerPromise = undefined;
            console.error('Email webhook initialization failed', errorSummary(error));
            throw error;
        });
        emailHandlerPromise = pending;
    }
    return emailHandlerPromise;
}

const configured = withConfigured(() => getProductionConfig().enabled);
const sameOrigin = withSameOrigin(() => getProductionConfig().baseUrl);

export default vercelHandler(
    route({
        'POST /api/webhooks/neon-auth': [configured, createNeonEmailWebhookHandler(getEmailHandler)],
        'ALL /api/auth/*': [configured, sameOrigin, createBetterAuthHandler(async () => {
            const auth = await getAuth();
            return auth ? req => auth.handler(req) : null;
        })]
    }),
    {
        functionPaths: new Set(['/api/auth', '/api/auth.js']),
        label: 'Authentication request failed',
        unavailableMessage: 'Sign-in is unavailable. Try again later.'
    }
);
