import { createPatchReadService } from '../server/services/patch-read-service.js';
import { route, vercelHandler } from '../server/middleware/index.js';
import { errorSummary } from '../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../server/middleware/fn/configured.js';
import { withSameOrigin } from '../server/middleware/fn/same-origin.js';
import { withSession } from '../server/middleware/fn/session.js';
import { withJsonBody } from '../server/middleware/fn/body.js';
import { createGetMeHandler, createUpdateMeHandler } from '../server/handlers/me.js';
import { getProductionConfig, getStore } from '../server/runtime/db.js';
import { authenticateProductionRequest } from '../server/runtime/auth.js';

let servicePromise;
function getService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!servicePromise) {
        const pending = (async () => {
            const store = await getStore();
            return store ? createPatchReadService({ store }) : null;
        })().catch(error => {
            if (servicePromise === pending) servicePromise = undefined;
            console.error('Profile service initialization failed', errorSummary(error));
            throw error;
        });
        servicePromise = pending;
    }
    return servicePromise;
}

const configured = withConfigured(() => getProductionConfig().enabled);
const sameOrigin = withSameOrigin(() => getProductionConfig().baseUrl);
const session = withSession(authenticateProductionRequest);

export default vercelHandler(
    route({
        'GET /api/me': [configured, session, createGetMeHandler(getService)],
        'PATCH /api/me': [configured, sameOrigin, session, withJsonBody(), createUpdateMeHandler(getService)]
    }),
    {
        functionPaths: null,
        label: 'Profile request failed',
        unavailableMessage: 'Account settings are unavailable. Try again later.'
    }
);
