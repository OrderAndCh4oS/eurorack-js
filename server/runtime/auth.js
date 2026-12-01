import { readConfig } from './config.js';
import { getPool } from './db.js';
import { errorSummary } from '../middleware/fn/error-boundary.js';

const SESSION_COOKIE_PATTERN = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

let authPromise;

export function hasSessionCookie(request) {
    const cookie = request.headers.get('cookie');
    return typeof cookie === 'string' && SESSION_COOKIE_PATTERN.test(cookie);
}

export function getAuth() {
    const config = readConfig();
    if (!config.enabled) return Promise.resolve(null);
    if (!authPromise) {
        const pending = (async () => {
            const [pool, { createAuth }] = await Promise.all([getPool(), import('../auth/better-auth.js')]);
            return createAuth(pool, process.env);
        })().catch(error => {
            if (authPromise === pending) authPromise = undefined;
            console.error('Auth initialization failed', errorSummary(error));
            throw error;
        });
        authPromise = pending;
    }
    return authPromise;
}

export async function authenticateProductionRequest(request) {
    // Skip Better Auth + DB round-trip when the browser sent no session cookie.
    if (!hasSessionCookie(request)) return null;
    const auth = await getAuth();
    if (!auth) return null;
    return (await auth.api.getSession({ headers: request.headers }))?.user || null;
}
