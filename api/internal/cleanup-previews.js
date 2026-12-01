import { createImageService } from '../../server/services/image-service.js';
import { route, vercelHandler } from '../../server/middleware/index.js';
import { errorSummary } from '../../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../../server/middleware/fn/configured.js';
import { withCronSecret } from '../../server/middleware/fn/cron-secret.js';
import { createCleanupPreviewsHandler } from '../../server/handlers/previews.js';
import { getProductionConfig, getStore } from '../../server/runtime/db.js';
import { getImageStore } from '../../server/runtime/images.js';

let servicePromise;
function getService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!servicePromise) {
        const pending = (async () => {
            const [store, imageStore] = await Promise.all([getStore(), getImageStore()]);
            return store ? createImageService({ store, imageStore }) : null;
        })().catch(error => {
            if (servicePromise === pending) servicePromise = undefined;
            console.error('Image cleanup service initialization failed', errorSummary(error));
            throw error;
        });
        servicePromise = pending;
    }
    return servicePromise;
}

const configured = withConfigured(() => getProductionConfig().enabled);
const cronSecret = withCronSecret(() => process.env.CRON_SECRET);

export default vercelHandler(
    route({
        'GET /api/internal/cleanup-previews': [configured, cronSecret, createCleanupPreviewsHandler(getService)]
    }),
    {
        functionPaths: null,
        label: 'Rack preview cleanup failed',
        unavailableMessage: 'Preview cleanup is unavailable. Try again later.'
    }
);
