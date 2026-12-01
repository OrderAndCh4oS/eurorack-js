import { HttpError } from '../../services/primitives.js';

export const securityHeaders = Object.freeze({
    'Cache-Control': 'private, no-store, max-age=0',
    'Vercel-CDN-Cache-Control': 'no-store',
    'CDN-Cache-Control': 'no-store',
    Vary: 'Cookie',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
});

export function json(body, status = 200, extraHeaders = null) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...securityHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            ...(extraHeaders || {})
        }
    });
}

export function safePathname(url) {
    try { return new URL(url).pathname; } catch { return '/'; }
}

export function errorSummary(error) {
    return {
        name: error?.name || 'Error',
        code: typeof error?.code === 'string' ? error.code : undefined
    };
}

export function withErrorBoundary({
    label = 'Application request failed',
    unavailableMessage = 'This service is temporarily unavailable. Try again later.'
} = {}) {
    return async (request, ctx, next) => {
        try {
            return await next();
        } catch (error) {
            if (error instanceof HttpError) {
                return json({ error: { code: error.code, message: error.message } }, error.status);
            }
            // Never log request bodies, DB connection strings, OAuth tokens, query values, or email.
            console.error(label, {
                method: request.method,
                path: ctx.path || safePathname(request.url),
                ...errorSummary(error)
            });
            return json({ error: { code: 'service_unavailable', message: unavailableMessage } }, 503);
        }
    };
}
