import { json } from '../middleware/fn/error-boundary.js';
import { clientRateKey } from '../middleware/fn/body.js';

export function createUploadPreviewHandler(getService) {
    return async (_request, ctx) => {
        const service = await getService();
        const { state, rendererVersion, theme, image, darkImage } = ctx.previewUpload;
        return json(await service.uploadPreview(ctx.user, { state, rendererVersion, theme }, image, darkImage), 201);
    };
}

export function createBackfillPreviewsHandler(getService) {
    return async (request, ctx) => {
        const service = await getService();
        const result = await service.ensurePreviews(ctx.user, ctx.params.id, {
            rateKey: ctx.user?.id || clientRateKey(request)
        });
        return json(result, result.pending ? 202 : 200);
    };
}

export function createCleanupPreviewsHandler(getService) {
    return async () => {
        const service = await getService();
        return json(await service.cleanupPreviews());
    };
}
