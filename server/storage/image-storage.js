import { LIMITS, assert } from '../services/primitives.js';
import { readImageConfig, readS3ImageConfig } from '../runtime/config.js';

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
    const client = clientOverride || new S3Client({
        endpoint: config.endpoint,
        region: config.region,
        credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey,
            ...(config.sessionToken ? { sessionToken: config.sessionToken } : {})
        },
        forcePathStyle: config.forcePathStyle
    });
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
