import { createPatchService } from '../../../server/services/patch-service.js';
import { route, vercelHandler } from '../../../server/middleware/index.js';
import { errorSummary } from '../../../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../../../server/middleware/fn/configured.js';
import { withSameOrigin } from '../../../server/middleware/fn/same-origin.js';
import { withSession } from '../../../server/middleware/fn/session.js';
import { withEmptyBody } from '../../../server/middleware/fn/body.js';
import { createBackfillPreviewsHandler } from '../../../server/handlers/previews.js';
import { getProductionConfig, getStore } from '../../../server/runtime/db.js';
import { authenticateProductionRequest } from '../../../server/runtime/auth.js';
import { getImageStore } from '../../../server/runtime/images.js';

async function renderStoredPatch(state, modes) {
    const { renderPatchPreviews } = await import('../../../server/rendering/render-patch-previews.js');
    return renderPatchPreviews(state, modes);
}

let servicePromise;
function getService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!servicePromise) {
        const pending = (async () => {
            const [store, imageStore] = await Promise.all([getStore(), getImageStore()]);
            return store ? createPatchService({ store, imageStore, renderPreviews: renderStoredPatch }) : null;
        })().catch(error => {
            if (servicePromise === pending) servicePromise = undefined;
            console.error('Preview backfill service initialization failed', errorSummary(error));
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
        'POST /api/patches/:id(ulid)/previews': [configured, sameOrigin, withEmptyBody(), session, createBackfillPreviewsHandler(getService)]
    }),
    {
        functionPaths: null,
        label: 'Rack preview backfill request failed',
        unavailableMessage: 'Preview generation is temporarily unavailable. Try again later.'
    }
);
