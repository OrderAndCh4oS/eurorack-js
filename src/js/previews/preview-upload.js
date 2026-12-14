import { PREVIEW_UPLOAD_BYTES } from '../patches/limits.js';

function encode(canvas, type, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

// Keep the lossless capture whenever it fits. Only the cloud upload needs
// compression, so cached thumbnails and local PNG exports stay unchanged.
export async function fitPreviewUpload(blob) {
    if (blob.size <= PREVIEW_UPLOAD_BYTES) return blob;
    const bitmap = await createImageBitmap(blob);
    try {
        const canvas = document.createElement('canvas');
        let type = 'image/webp';
        for (const scale of [1, 0.75, 0.5]) {
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const context = canvas.getContext('2d');
            context.imageSmoothingQuality = 'high';
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            for (const quality of [0.95, 0.85]) {
                let image = await encode(canvas, type, quality);
                // Browsers without WebP encoding can silently return PNG.
                if (type === 'image/webp' && image?.type !== type) {
                    type = 'image/jpeg';
                    image = await encode(canvas, type, quality);
                }
                if (image?.size && image.size <= PREVIEW_UPLOAD_BYTES) return image;
            }
        }
        throw new Error('Unable to compress the rack preview for upload.');
    } finally {
        bitmap.close();
    }
}
