import { LIMITS, assert, HttpError } from '../services/primitives.js';

let sharpPromise;
function loadSharp() {
    if (!sharpPromise) {
        const pending = import('sharp').then(mod => mod.default).catch(error => {
            if (sharpPromise === pending) sharpPromise = undefined;
            throw error;
        });
        sharpPromise = pending;
    }
    return sharpPromise;
}

export async function hasRackDetail(thumbnail) {
    // A nonempty rack has contrasting panel controls and rails. A nearly
    // uniform WebP can still decode successfully and have the right dimensions.
    const sharp = await loadSharp();
    const { channels } = await sharp(thumbnail, { limitInputPixels: LIMITS.imagePixels }).stats();
    return channels.slice(0, 3).some(channel => channel.max - channel.min > 12);
}

export async function rasterVariants(input, mode = 'light') {
    assert(input.byteLength && input.byteLength <= LIMITS.uploadBytes, 'Rack image exceeds 2 MiB.', 413, 'image_too_large');
    const sharp = await loadSharp();
    try {
        const metadata = await sharp(input, { limitInputPixels: LIMITS.imagePixels, animated: false }).metadata();
        assert(['png', 'jpeg', 'webp'].includes(metadata.format) && (metadata.pages || 1) === 1, 'Upload a single PNG, JPEG or WebP rack image.');
        assert(metadata.width > 0 && metadata.height > 0 && metadata.width * metadata.height <= LIMITS.imagePixels, 'Rack image dimensions are too large.');
        // Decode then re-encode: never serve uploaded SVG, metadata, or untrusted original bytes.
        const background = mode === 'dark' ? '#171813' : '#f0eee2';
        const clean = sharp(input, { limitInputPixels: LIMITS.imagePixels }).rotate().flatten({ background });
        const buffers = await Promise.all([
            clean.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).png({ palette: true, colours: 128, compressionLevel: 9 }).toBuffer(),
            clean.clone().resize({ width: 640, height: 420, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer(),
            clean.clone().resize({ width: 1200, height: 630, fit: 'contain', background }).png({ palette: true, colours: 128, compressionLevel: 9 }).toBuffer()
        ]);
        assert(buffers.reduce((n, b) => n + b.length, 0) <= LIMITS.imageBytes, 'Rack image is too complex; use a smaller capture.', 413, 'image_too_large');
        return Object.fromEntries(await Promise.all(['full', 'thumbnail', 'social'].map(async (name, i) => {
            const size = await sharp(buffers[i]).metadata();
            return [mode === 'dark' ? `dark-${name}` : name, { body: buffers[i], width: size.width, height: size.height, format: size.format, contentType: `image/${size.format}` }];
        })));
    } catch (error) {
        if (error instanceof HttpError) throw error;
        console.warn('Rack image rasterization failed', {
            mode,
            name: error?.name || 'Error',
            code: typeof error?.code === 'string' ? error.code : undefined
        });
        throw new HttpError(400, 'invalid_image', 'The rack image could not be decoded.');
    }
}
