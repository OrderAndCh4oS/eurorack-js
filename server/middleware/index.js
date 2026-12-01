import { HttpError } from '../services/primitives.js';
import { withErrorBoundary } from './fn/error-boundary.js';
import { withForwardedRoute, withRequestContext } from './fn/forwarded-route.js';

export { securityHeaders, json, safePathname, errorSummary, withErrorBoundary } from './fn/error-boundary.js';
export { forwardedRequest, withForwardedRoute, withRequestContext } from './fn/forwarded-route.js';
export { withConfigured } from './fn/configured.js';
export { withSameOrigin } from './fn/same-origin.js';
export { withSession } from './fn/session.js';
export { withCronSecret } from './fn/cron-secret.js';
export {
    clientRateKey,
    boundedBody,
    readJson,
    readMultipartPreview,
    withJsonBody,
    withEmptyBody,
    withMultipartPreview
} from './fn/body.js';

const PARAM_PATTERNS = {
    ulid: '[0-7][0-9A-HJKMNP-TV-Z]{25}',
    variant: '(?:dark-)?(?:full|thumbnail|social)'
};

function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePathPattern(pattern) {
    if (!pattern) return () => ({});
    if (pattern.endsWith('/*')) {
        const prefix = pattern.slice(0, -1); // keeps trailing '/'
        return pathname => (pathname.startsWith(prefix) ? {} : null);
    }
    const optionalPng = pattern.endsWith('(.png)?');
    const source = optionalPng ? pattern.slice(0, -7) : pattern;
    const names = [];
    const regexSource = source
        .split('/')
        .map(segment => {
            const match = /^:([A-Za-z_][A-Za-z0-9_]*)(?:\(([a-z]+)\))?$/.exec(segment);
            if (!match) return escapeRegex(segment);
            names.push(match[1]);
            return `(${match[2] ? PARAM_PATTERNS[match[2]] : '[^/]+'})`;
        })
        .join('/');
    const regex = new RegExp(`^${regexSource}${optionalPng ? '(?:\\.png)?' : ''}$`);
    return pathname => {
        const match = regex.exec(pathname);
        if (!match) return null;
        const params = {};
        for (let i = 0; i < names.length; i++) params[names[i]] = match[i + 1];
        return params;
    };
}

function parseRouteKey(key) {
    const space = key.indexOf(' ');
    const methodPart = space === -1 ? key : key.slice(0, space);
    const pathPart = space === -1 ? null : key.slice(space + 1).trim();
    const methods = methodPart === 'ALL' ? null : new Set(methodPart.split('|'));
    return { methods, matchPath: compilePathPattern(pathPart) };
}

/**
 * Compose Web-Fetch middleware left-to-right around a handler.
 * Allocates a fresh per-request `ctx` so concurrent Fluid Compute requests stay isolated.
 */
export function compose(handler, ...middlewares) {
    return async (request, initialCtx = {}) => {
        const ctx = { ...initialCtx };
        let index = -1;
        const dispatch = async i => {
            if (i <= index) throw new Error('Middleware called next() more than once.');
            index = i;
            const fn = middlewares[i];
            if (!fn) return handler(request, ctx);
            return fn(request, ctx, nextRequest => {
                if (nextRequest) request = nextRequest;
                return dispatch(i + 1);
            });
        };
        return dispatch(0);
    };
}

/**
 * Declarative per-resource route table that fans out to one or many handlers.
 * Each entry accepts either a handler function or `[...middlewares, handler]`.
 */
export function route(table, { notFoundOnMethodMismatch = false } = {}) {
    const entries = Object.entries(table).map(([key, spec]) => {
        const steps = Array.isArray(spec) ? spec : [spec];
        const handler = steps.at(-1);
        const middlewares = steps.slice(0, -1);
        return {
            ...parseRouteKey(key),
            run: compose(handler, ...middlewares)
        };
    });

    return compose(async (request, ctx) => {
        let matchedPath = false;
        for (const entry of entries) {
            const params = entry.matchPath(ctx.path);
            if (!params) continue;
            matchedPath = true;
            if (!entry.methods || entry.methods.has(ctx.method)) {
                ctx.params = params;
                return entry.run(request, ctx);
            }
        }
        if (matchedPath && !notFoundOnMethodMismatch) {
            throw new HttpError(405, 'method_not_allowed', 'This method is not supported.');
        }
        throw new HttpError(404, 'not_found', 'Not found.');
    }, withRequestContext());
}

/**
 * Wrap a route handler as a Vercel Web-Fetch function with error boundary + rewrite forwarding.
 */
export function vercelHandler(handler, {
    functionPaths,
    label = 'Application request failed',
    unavailableMessage = 'This service is temporarily unavailable. Try again later.',
    middlewares = []
} = {}) {
    const pipeline = compose(
        handler,
        withErrorBoundary({ label, unavailableMessage }),
        withForwardedRoute(functionPaths),
        ...middlewares
    );
    return {
        fetch(request) {
            return pipeline(request);
        }
    };
}
