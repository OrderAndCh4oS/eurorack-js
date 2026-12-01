import { HttpError } from '../../services/primitives.js';

const VALID_PAGE_ROUTE = /^\/(?:sitemap-patches\.xml|patches(?:\/[A-Za-z0-9_-]+)?)$/;
const VALID_API_ROUTE = /^\/(?:api\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*|patches\/[0-7][0-9A-HJKMNP-TV-Z]{25}(?:\/images\/[0-7][0-9A-HJKMNP-TV-Z]{25}\/(?:dark-)?(?:thumbnail|(?:full|thumbnail|social)\.png))?)\/?$/;
const DEFAULT_FUNCTION_PATHS = new Set([
    '/api', '/api/', '/api/index', '/api/index.js',
    '/api/auth', '/api/auth.js',
    '/api/images', '/api/images.js',
    '/api/site', '/api/site.js'
]);
const PATCH_INSTANCE_PATH = /^\/api\/patches\/[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

function canForwardPathname(pathname, route, functionPaths) {
    if (functionPaths === null) return false;
    if (typeof functionPaths === 'function') return !!functionPaths(pathname, route);
    if (functionPaths instanceof RegExp) return functionPaths.test(pathname);
    return functionPaths.has(pathname) || PATCH_INSTANCE_PATH.test(pathname);
}

/**
 * Restore the original source pathname conveyed by a Vercel rewrite (`?__path=...`)
 * without mutating streaming bodies or overriding unrelated direct API paths.
 */
export function forwardedRequest(request, functionPaths = DEFAULT_FUNCTION_PATHS) {
    const url = new URL(request.url);
    const routes = url.searchParams.getAll('__path');
    if (routes.length > 1) throw new HttpError(400, 'invalid_route', 'Ambiguous application route.');
    const route = routes[0];
    if (route !== undefined && !VALID_PAGE_ROUTE.test(route) && !VALID_API_ROUTE.test(route)) {
        throw new HttpError(400, 'invalid_route', 'Invalid application route.');
    }
    if (route && canForwardPathname(url.pathname, route, functionPaths)) {
        url.pathname = route;
    }
    if (route !== undefined) {
        url.searchParams.delete('__path');
        return new Request(url, request);
    }
    return request;
}

export function withForwardedRoute(functionPaths = DEFAULT_FUNCTION_PATHS) {
    return async (request, ctx, next) => {
        const forwarded = forwardedRequest(request, functionPaths);
        const url = new URL(forwarded.url);
        ctx.url = url;
        ctx.path = url.pathname.replace(/\/$/, '') || '/';
        ctx.method = forwarded.method;
        return next(forwarded);
    };
}

export function withRequestContext() {
    return async (request, ctx, next) => {
        if (!ctx.url) {
            const url = new URL(request.url);
            ctx.url = url;
            ctx.path = url.pathname.replace(/\/$/, '') || '/';
            ctx.method = request.method;
        }
        return next();
    };
}
