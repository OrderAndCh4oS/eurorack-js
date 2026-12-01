import { LIMITS, HttpError, assert } from '../../services/primitives.js';

export function clientRateKey(request) {
    for (const header of ['x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for']) {
        const value = request.headers.get(header);
        if (!value) continue;
        const candidate = value.split(',')[0].trim();
        if (candidate && candidate.length <= 64) return `ip:${candidate}`;
    }
    return 'ip:unknown';
}

export async function boundedBody(request, maximum) {
    assert(Number(request.headers.get('content-length') || 0) <= maximum, 'Request body is too large.', 413, 'request_too_large');
    const chunks = [];
    let length = 0;
    const reader = request.body?.getReader();
    if (!reader) return new Uint8Array();
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > maximum) {
            await reader.cancel();
            throw new HttpError(413, 'request_too_large', 'Request body is too large.');
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks, length);
}

export async function readJson(request, maxBytes = LIMITS.stateBytes + 16384) {
    assert(request.headers.get('content-type')?.split(';')[0].trim() === 'application/json', 'Use application/json.', 415, 'unsupported_media_type');
    try {
        const value = JSON.parse(Buffer.from(await boundedBody(request, maxBytes)).toString('utf8'));
        assert(value && !Array.isArray(value) && typeof value === 'object', 'Expected a JSON object.');
        return value;
    } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'invalid_json', 'Invalid JSON request.');
    }
}

export async function readMultipartPreview(request) {
    assert(request.headers.get('content-type')?.startsWith('multipart/form-data;'), 'Upload a multipart rack image and state.', 415, 'unsupported_media_type');
    const bytes = await boundedBody(request, 2 * LIMITS.uploadBytes + LIMITS.stateBytes + 16384);
    let form;
    try {
        form = await new Request(request.url, {
            method: 'POST',
            headers: { 'content-type': request.headers.get('content-type') },
            body: bytes
        }).formData();
    } catch {
        throw new HttpError(400, 'invalid_upload', 'Invalid rack image upload.');
    }
    const file = form.get('image');
    assert(file && typeof file.arrayBuffer === 'function', 'Rack image is required.');
    const dark = form.get('darkImage');
    assert(!form.has('darkImage') || typeof dark?.arrayBuffer === 'function', 'Invalid dark rack image.');
    let state;
    try { state = JSON.parse(form.get('state')); }
    catch { throw new HttpError(400, 'invalid_patch', 'Upload the exact saved patch state with its image.'); }
    return {
        state,
        rendererVersion: form.get('rendererVersion') || undefined,
        theme: form.get('theme') || undefined,
        image: Buffer.from(await file.arrayBuffer()),
        darkImage: dark ? Buffer.from(await dark.arrayBuffer()) : undefined
    };
}

export function withJsonBody(maxBytes = LIMITS.stateBytes + 16384) {
    return async (request, ctx, next) => {
        ctx.body = await readJson(request, maxBytes);
        return next();
    };
}

export function withEmptyBody() {
    return async (request, _ctx, next) => {
        await boundedBody(request, 0);
        return next();
    };
}

export function withMultipartPreview() {
    return async (request, ctx, next) => {
        ctx.previewUpload = await readMultipartPreview(request);
        return next();
    };
}
