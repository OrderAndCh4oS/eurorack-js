import sharp from 'sharp';
import { LIMITS, assert, HttpError } from './validation.js';
import { readImageConfig, readS3ImageConfig } from './config.js';

export async function hasRackDetail(thumbnail) {
    // A nonempty rack has contrasting panel controls and rails. A nearly
    // uniform WebP can still decode successfully and have the right dimensions.
    const { channels } = await sharp(thumbnail, { limitInputPixels: LIMITS.imagePixels }).stats();
    return channels.slice(0, 3).some(channel => channel.max - channel.min > 12);
}

export async function rasterVariants(input, mode = 'light') {
    assert(input.byteLength && input.byteLength <= LIMITS.uploadBytes, 'Rack image exceeds 2 MiB.', 413, 'image_too_large');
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
const IMAGE_STORE_TIMEOUT_MS = 15000;
async function readBoundedBody(body) {
    assert(body, 'Rack image is unavailable.', 503, 'image_unavailable');
    if (typeof body.transformToWebStream === 'function') {
        const stream = body.transformToWebStream();
        const reader = stream.getReader();
        const chunks = [];
        let bytes = 0;
        try {
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                bytes += value.byteLength;
                assert(bytes <= LIMITS.imageBytes, 'Stored rack image is too large.', 503, 'image_unavailable');
                chunks.push(value);
            }
            return Buffer.concat(chunks, bytes);
        } catch (error) {
            await reader.cancel().catch(() => {});
            throw error;
        } finally {
            reader.releaseLock();
        }
    }
    const raw = Buffer.from(await body.transformToByteArray());
    assert(raw.byteLength <= LIMITS.imageBytes, 'Stored rack image is too large.', 503, 'image_unavailable');
    return raw;
}
export async function createS3ImageStore(env = process.env, clientOverride) {
    const config = readS3ImageConfig(env);
    assert(config.enabled, 'Private object storage is not configured.', 503, 'images_unavailable');
    const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const client = clientOverride || new S3Client({ endpoint: config.endpoint, region: config.region,
        credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, ...(config.sessionToken ? { sessionToken: config.sessionToken } : {}) },
        forcePathStyle: config.forcePathStyle });
    return {
        async put(key, body, { contentType = 'image/png' } = {}) {
            await client.send(new PutObjectCommand({ Bucket: config.bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'private, no-store' }),
                { abortSignal: AbortSignal.timeout(IMAGE_STORE_TIMEOUT_MS) });
        },
        async get(key) {
            const result = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }),
                { abortSignal: AbortSignal.timeout(IMAGE_STORE_TIMEOUT_MS) });
            if (typeof result.ContentLength === 'number' && result.ContentLength > LIMITS.imageBytes) {
                await result.Body?.destroy?.();
                assert(false, 'Stored rack image is too large.', 503, 'image_unavailable');
            }
            return readBoundedBody(result.Body);
        },
        async delete(key) {
            await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
                { abortSignal: AbortSignal.timeout(IMAGE_STORE_TIMEOUT_MS) });
        }
    };
}

export async function createImageStore(env = process.env) {
    const config = readImageConfig(env);
    assert(config.enabled, 'Private image storage is not configured.', 503, 'images_unavailable');
    if (config.provider === 'vercel-blob') {
        const { createVercelBlobImageStore } = await import('./vercel-blob-image-store.js');
        return createVercelBlobImageStore(env);
    }
    return createS3ImageStore(env);
}
