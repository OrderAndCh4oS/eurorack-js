import { HttpError } from '../services/primitives.js';
import { compose, route } from '../middleware/index.js';
import { withErrorBoundary } from '../middleware/fn/error-boundary.js';
import { withConfigured } from '../middleware/fn/configured.js';
import { createPublicPatchesHandler } from './public-patches.js';
import { createGetPatchHandler } from './patches.js';
import { isSiteRoute, serveSite } from '../rendering/site-handler.js';

export function createPublicReadApi({ enabled = true, getService, configurationMessage } = {}) {
    const configured = withConfigured(enabled, configurationMessage);
    return compose(
        route({
            'GET|HEAD /api/public-patches': [configured, createPublicPatchesHandler(getService, { anonymous: true })],
            'GET /api/patches/:id(ulid)': [configured, createGetPatchHandler(getService, { anonymous: true })]
        }),
        withErrorBoundary({
            label: 'Public patch read failed',
            unavailableMessage: 'Saved patches are unavailable. Try again later.'
        })
    );
}

export function createSiteHandler({ enabled = true, getService, configurationMessage } = {}) {
    const publicApi = createPublicReadApi({ enabled, getService, configurationMessage });
    return async (request, ctx) => {
        if (!isSiteRoute(ctx.path)) throw new HttpError(404, 'not_found', 'Not found.');
        return serveSite(request, publicApi);
    };
}
