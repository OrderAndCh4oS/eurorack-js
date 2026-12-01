import { readConfig } from './config.js';
import { errorSummary } from '../middleware/fn/error-boundary.js';

let imageStorePromise;

/**
 * Lazy private object storage singleton (Vercel Blob or S3).
 * Imports `storage/image-storage.js` directly so image delivery and cleanup never pull in `sharp`.
 */
export function getImageStore() {
    const config = readConfig();
    if (!config.enabled || !config.imagesEnabled) return Promise.resolve(undefined);
    if (!imageStorePromise) {
        const pending = (async () => {
            const { createImageStore } = await import('../storage/image-storage.js');
            return createImageStore(process.env);
        })().catch(error => {
            if (imageStorePromise === pending) imageStorePromise = undefined;
            console.error('Image storage initialization failed', errorSummary(error));
            throw error;
        });
        imageStorePromise = pending;
    }
    return imageStorePromise;
}
