import { createPatchReadService } from '../server/services/patch-read-service.js';
import { vercelHandler } from '../server/middleware/index.js';
import { errorSummary } from '../server/middleware/fn/error-boundary.js';
import { createSiteHandler } from '../server/handlers/site.js';
import { getProductionConfig, getStore } from '../server/runtime/db.js';

let readServicePromise;
function getReadService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!readServicePromise) {
        const pending = (async () => {
            const store = await getStore();
            return store ? createPatchReadService({ store }) : null;
        })().catch(error => {
            if (readServicePromise === pending) readServicePromise = undefined;
            console.error('Public patch read service initialization failed', errorSummary(error));
            throw error;
        });
        readServicePromise = pending;
    }
    return readServicePromise;
}

export default vercelHandler(
    createSiteHandler({
        enabled: () => getProductionConfig().enabled,
        getService: getReadService
    }),
    {
        functionPaths: new Set(['/api/site', '/api/site.js']),
        label: 'Site request failed',
        unavailableMessage: 'This page is temporarily unavailable. Try again later.'
    }
);
