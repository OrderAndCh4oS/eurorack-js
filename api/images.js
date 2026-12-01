import { createImageService } from '../server/services/image-service.js';
import { route, vercelHandler } from '../server/middleware/index.js';
import { errorSummary } from '../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../server/middleware/fn/configured.js';
import { withSession } from '../server/middleware/fn/session.js';
import { createImageHandler } from '../server/handlers/images.js';
import { getProductionConfig, getStore } from '../server/runtime/db.js';
import { authenticateProductionRequest } from '../server/runtime/auth.js';
import { getImageStore } from '../server/runtime/images.js';

let servicePromise;
function getService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!servicePromise) {
        const pending = (async () => {
            const [store, imageStore] = await Promise.all([getStore(), getImageStore()]);
            return store ? createImageService({ store, imageStore }) : null;
        })().catch(error => {
            if (servicePromise === pending) servicePromise = undefined;
            console.error('Image service initialization failed', errorSummary(error));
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
        'GET|HEAD /patches/:id/images/:previewId/:variant(variant)(.png)?': [configured, session, createImageHandler(getService)]
    }, { notFoundOnMethodMismatch: true }),
    {
        functionPaths: new Set(['/api/images', '/api/images.js']),
        label: 'Rack preview image request failed',
        unavailableMessage: 'Preview unavailable. Try again later.'
    }
);
