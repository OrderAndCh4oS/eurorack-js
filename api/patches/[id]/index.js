import { createPatchService } from '../../../server/services/patch-service.js';
import { route, vercelHandler } from '../../../server/middleware/index.js';
import { errorSummary } from '../../../server/middleware/fn/error-boundary.js';
import { withConfigured } from '../../../server/middleware/fn/configured.js';
import { withSameOrigin } from '../../../server/middleware/fn/same-origin.js';
import { withSession } from '../../../server/middleware/fn/session.js';
import { withJsonBody } from '../../../server/middleware/fn/body.js';
import {
    createCopyHandler,
    createDeletePatchHandler,
    createGetPatchHandler,
    createLikeHandler,
    createUpdatePatchHandler,
    createVisibilityHandler
} from '../../../server/handlers/patches.js';
import { getProductionConfig, getStore } from '../../../server/runtime/db.js';
import { authenticateProductionRequest } from '../../../server/runtime/auth.js';
import { getImageStore } from '../../../server/runtime/images.js';

let servicePromise;
function getService() {
    if (!getProductionConfig().enabled) return Promise.resolve(null);
    if (!servicePromise) {
        const pending = (async () => {
            const [store, imageStore] = await Promise.all([getStore(), getImageStore()]);
            return store ? createPatchService({ store, imageStore }) : null;
        })().catch(error => {
            if (servicePromise === pending) servicePromise = undefined;
            console.error('Patch service initialization failed', errorSummary(error));
            throw error;
        });
        servicePromise = pending;
    }
    return servicePromise;
}

const configured = withConfigured(() => getProductionConfig().enabled);
const sameOrigin = withSameOrigin(() => getProductionConfig().baseUrl);
const session = withSession(authenticateProductionRequest);
const jsonBody = withJsonBody();

const PATCH_INSTANCE_PATH = /^\/api\/patches\/[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export default vercelHandler(
    route({
        'GET /api/patches/:id(ulid)': [configured, session, createGetPatchHandler(getService)],
        'PUT /api/patches/:id(ulid)': [configured, sameOrigin, session, jsonBody, createUpdatePatchHandler(getService)],
        'DELETE /api/patches/:id(ulid)': [configured, sameOrigin, session, jsonBody, createDeletePatchHandler(getService)],
        'PUT /api/patches/:id(ulid)/visibility': [configured, sameOrigin, session, jsonBody, createVisibilityHandler(getService)],
        'PUT /api/patches/:id(ulid)/like': [configured, sameOrigin, session, jsonBody, createLikeHandler(getService)],
        'POST /api/patches/:id(ulid)/copies': [configured, sameOrigin, session, jsonBody, createCopyHandler(getService)]
    }),
    {
        // Only allow rewrite forwarding onto sub-actions of the same patch ID.
        functionPaths: (pathname, rewritten) => PATCH_INSTANCE_PATH.test(pathname) && (
            rewritten === `${pathname}/visibility`
            || rewritten === `${pathname}/like`
            || rewritten === `${pathname}/copies`
        ),
        label: 'Cloud patch request failed',
        unavailableMessage: 'Saved patches are unavailable. Try again later.'
    }
);
