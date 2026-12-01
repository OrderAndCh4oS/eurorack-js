import { createPatchReadService } from '../server/services/patch-read-service.js';
import { route, vercelHandler } from '../server/middleware/index.js';
import { errorSummary } from '../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../server/middleware/fn/configured.js';
import { withSession } from '../server/middleware/fn/session.js';
import { createPublicPatchesHandler } from '../server/handlers/public-patches.js';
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
            console.error('Public patch read service initialization failed', errorSummary(error));
            throw error;
        });
        servicePromise = pending;
    }
    return servicePromise;
}

const configured = withConfigured(() => getProductionConfig().enabled);
const session = withSession(authenticateProductionRequest);

export default vercelHandler(
    route({
        'GET|HEAD /api/public-patches': [configured, session, createPublicPatchesHandler(getService)]
    }),
    {
        functionPaths: null,
        label: 'Public patches request failed',
        unavailableMessage: 'Saved patches are unavailable. Try again later.'
    }
);
