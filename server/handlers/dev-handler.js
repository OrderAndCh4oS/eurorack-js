import { createPatchService } from '../services/patch-service.js';
import { compose, route } from '../middleware/index.js';
import { errorSummary, withErrorBoundary } from '../middleware/fn/error-boundary.js';
import { withConfigured } from '../middleware/fn/configured.js';
import { withSameOrigin } from '../middleware/fn/same-origin.js';
import { withCronSecret } from '../middleware/fn/cron-secret.js';
import { withSession } from '../middleware/fn/session.js';
import { withEmptyBody, withJsonBody, withMultipartPreview } from '../middleware/fn/body.js';
import { createConfigHandler } from './config.js';
import { createGetMeHandler, createUpdateMeHandler } from './me.js';
import { createPublicPatchesHandler } from './public-patches.js';
import {
    createCopyHandler,
    createCreatePatchHandler,
    createDeletePatchHandler,
    createGetPatchHandler,
    createLikeHandler,
    createListMyPatchesHandler,
    createUpdatePatchHandler,
    createVisibilityHandler
} from './patches.js';
import {
    createBackfillPreviewsHandler,
    createCleanupPreviewsHandler,
    createUploadPreviewHandler
} from './previews.js';
import { createImageHandler } from './images.js';
import { createBetterAuthHandler, createNeonEmailWebhookHandler } from './auth.js';
import { getProductionConfig, getStore } from '../runtime/db.js';
import { authenticateProductionRequest, getAuth } from '../runtime/auth.js';
import { getImageStore } from '../runtime/images.js';

function buildUnifiedRouteTable({
    enabled,
    baseUrl,
    authMethods,
    imagesEnabled,
    cleanupSecret,
    configurationMessage,
    getService,
    authenticate,
    getAuthHandler,
    getEmailHandler
}) {
    const configured = withConfigured(enabled, configurationMessage);
    const sameOrigin = withSameOrigin(baseUrl);
    const session = withSession(authenticate);
    const requireSession = withSession(authenticate, { required: true });
    const jsonBody = withJsonBody();

    return route({
        'GET /api/config': createConfigHandler({ enabled, authMethods, imagesEnabled, configurationMessage }),
        'POST /api/webhooks/neon-auth': [configured, createNeonEmailWebhookHandler(getEmailHandler)],
        'ALL /api/auth/*': [configured, sameOrigin, createBetterAuthHandler(getAuthHandler)],
        'GET /api/internal/cleanup-previews': [configured, withCronSecret(cleanupSecret), createCleanupPreviewsHandler(getService)],
        'GET|HEAD /api/public-patches': [configured, session, createPublicPatchesHandler(getService)],
        'GET /api/me': [configured, session, createGetMeHandler(getService)],
        'PATCH /api/me': [configured, sameOrigin, session, jsonBody, createUpdateMeHandler(getService)],
        'GET /api/patches': [configured, session, createListMyPatchesHandler(getService)],
        'POST /api/patches': [configured, sameOrigin, session, jsonBody, createCreatePatchHandler(getService)],
        'POST /api/patch-previews': [configured, sameOrigin, requireSession, withMultipartPreview(), createUploadPreviewHandler(getService)],
        'GET /api/patches/:id(ulid)': [configured, session, createGetPatchHandler(getService)],
        'PUT /api/patches/:id(ulid)': [configured, sameOrigin, session, jsonBody, createUpdatePatchHandler(getService)],
        'DELETE /api/patches/:id(ulid)': [configured, sameOrigin, session, jsonBody, createDeletePatchHandler(getService)],
        'POST /api/patches/:id(ulid)/previews': [configured, sameOrigin, withEmptyBody(), session, createBackfillPreviewsHandler(getService)],
        'PUT /api/patches/:id(ulid)/visibility': [configured, sameOrigin, session, jsonBody, createVisibilityHandler(getService)],
        'PUT /api/patches/:id(ulid)/like': [configured, sameOrigin, session, jsonBody, createLikeHandler(getService)],
        'POST /api/patches/:id(ulid)/copies': [configured, sameOrigin, session, jsonBody, createCopyHandler(getService)],
        'GET|HEAD /patches/:id/images/:previewId/:variant(variant)(.png)?': [configured, session, createImageHandler(getService)]
    });
}

/**
 * Unified local/test HTTP handler composing the exact same middleware and handlers
 * used by the isolated Vercel routes in `api/`.
 */
export function createHandler({
    store,
    authenticate = async () => null,
    authHandler,
    emailHandler,
    authMethods = { google: true, magicLink: false },
    imageStore,
    baseUrl = 'http://localhost:3000',
    enabled = true,
    configurationMessage,
    cleanupSecret,
    service: suppliedService,
    ...serviceOptions
} = {}) {
    const service = suppliedService || (store && createPatchService({ store, imageStore, ...serviceOptions }));
    const router = buildUnifiedRouteTable({
        enabled,
        baseUrl,
        authMethods,
        imagesEnabled: !!imageStore,
        cleanupSecret,
        configurationMessage,
        getService: async () => service,
        authenticate,
        getAuthHandler: async () => authHandler,
        getEmailHandler: async () => emailHandler
    });

    return compose(router, withErrorBoundary({
        label: 'Cloud patch request failed',
        unavailableMessage: 'Saved patches are unavailable. Try again later.'
    }));
}

let devServicePromise;
function getDevPatchService() {
    if (!devServicePromise) {
        const pending = (async () => {
            const [store, imageStore] = await Promise.all([getStore(), getImageStore()]);
            if (!store) return null;
            return createPatchService({
                store,
                imageStore,
                renderPreviews: async (state, modes) => {
                    const { renderPatchPreviews } = await import('../rendering/render-patch-previews.js');
                    return renderPatchPreviews(state, modes);
                }
            });
        })().catch(error => {
            if (devServicePromise === pending) devServicePromise = undefined;
            console.error('Patch service initialization failed', errorSummary(error));
            throw error;
        });
        devServicePromise = pending;
    }
    return devServicePromise;
}

let devEmailHandlerPromise;
function getDevEmailHandler() {
    const config = getProductionConfig();
    if (!config.enabled || !config.emailAuth) return Promise.resolve(null);
    if (!devEmailHandlerPromise) {
        const pending = (async () => {
            const { createNeonEmailHandler } = await import('../auth/neon-auth-email.js');
            return createNeonEmailHandler(config.emailAuth, config.baseUrl);
        })().catch(error => {
            if (devEmailHandlerPromise === pending) devEmailHandlerPromise = undefined;
            console.error('Email webhook initialization failed', errorSummary(error));
            throw error;
        });
        devEmailHandlerPromise = pending;
    }
    return devEmailHandlerPromise;
}

/**
 * Lazy production handler for `scripts/dev-server.mjs`.
 * Pipeline is composed once; all per-request state lives in `ctx`.
 */
export const productionHandler = compose(
    buildUnifiedRouteTable({
        enabled: () => getProductionConfig().enabled,
        baseUrl: () => getProductionConfig().baseUrl || 'http://localhost:3000',
        authMethods: () => getProductionConfig().authMethods,
        imagesEnabled: () => getProductionConfig().imagesEnabled,
        cleanupSecret: () => process.env.CRON_SECRET,
        getService: getDevPatchService,
        authenticate: authenticateProductionRequest,
        getAuthHandler: async () => {
            const auth = await getAuth();
            return auth ? req => auth.handler(req) : null;
        },
        getEmailHandler: getDevEmailHandler
    }),
    withErrorBoundary({
        label: 'Cloud patch request failed',
        unavailableMessage: 'Saved patches are unavailable. Try again later.'
    })
);

export default productionHandler;
