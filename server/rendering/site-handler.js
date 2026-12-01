import { readFile } from 'node:fs/promises';
import { siteOrigin } from './sitemaps.js';

let server;
let shell;

export function isSiteRoute(pathname) {
    return pathname === '/sitemap-patches.xml' || pathname === '/patches' ||
        /^\/patches\/[^/]+$/.test(pathname) && pathname !== '/patches/modules';
}

export async function serveSite(request, patchApi) {
    if (!server) {
        const pending = import('../../web/.generated/server/app.js').then(async ({ server: app }) => {
            await app.init({ env: process.env });
            return app;
        }).catch(error => {
            if (server === pending) server = null;
            throw error;
        });
        server = pending;
    }
    return (await server).respond(request, { platform: {
        siteOrigin, patchApi,
        rackShell: () => {
            if (!shell) {
                const pending = readFile(new URL('../../web/.generated/rack-shell.html', import.meta.url), 'utf8')
                    .catch(error => {
                        if (shell === pending) shell = null;
                        throw error;
                    });
                shell = pending;
            }
            return shell;
        }
    } });
}
