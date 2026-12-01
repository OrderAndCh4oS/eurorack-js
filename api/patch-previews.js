import { createPatchService } from '../server/services/patch-service.js';
import { route, vercelHandler } from '../server/middleware/index.js';
import { errorSummary } from '../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../server/middleware/fn/configured.js';
import { withSameOrigin } from '../server/middleware/fn/same-origin.js';
import { withSession } from '../server/middleware/fn/session.js';
import { withMultipartPreview } from '../server/middleware/fn/body.js';
import { createUploadPreviewHandler } from '../server/handlers/previews.js';
import { getProductionConfig, getStore } from '../server/runtime/db.js';
import { authenticateProductionRequest } from '../server/runtime/auth.js';
import { getImageStore } from '../server/runtime/images.js';

let servicePromise;
function getService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!servicePromise) {
        const pending = (async () => {
            const [store, imageStore] = await Promise.all([getStore(), getImageStore()]);
            return store ? createPatchService({ store, imageStore }) : null;
        })().catch(error => {
            if (servicePromise === pending) servicePromise = undefined;
            console.error('Preview upload service initialization failed', errorSummary(error));
            throw error;
        });
        servicePromise = pending;
    }
    return servicePromise;
}

const configured = withConfigured(() => getProductionConfig().enabled);
const sameOrigin = withSameOrigin(() => getProductionConfig().baseUrl);
const requireSession = withSession(authenticateProductionRequest, { required: true });

export default vercelHandler(
    route({
        'POST /api/patch-previews': [configured, sameOrigin, requireSession, withMultipartPreview(), createUploadPreviewHandler(getService)]
    }),
    {
        functionPaths: null,
        label: 'Rack preview upload failed',
        unavailableMessage: 'Preview upload is unavailable. Try again later.'
    }
);
