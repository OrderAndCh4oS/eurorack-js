import { readFile } from 'node:fs/promises';
import { siteOrigin } from './sitemaps.js';

let server;
let shell;

export function isSiteRoute(pathname) {
    return pathname === '/sitemap-patches.xml' || pathname === '/patches' ||
        /^\/patches\/[^/]+$/.test(pathname) && pathname !== '/patches/modules';
}

export async function serveSite(request, patchApi) {
    server ??= import('../web/.generated/server/app.js').then(async ({ server }) => {
        await server.init({ env: process.env });
        return server;
    }).catch(error => { server = null; throw error; });
    return (await server).respond(request, { platform: {
        siteOrigin, patchApi,
        rackShell: () => shell ??= readFile(new URL('../web/.generated/rack-shell.html', import.meta.url), 'utf8')
            .catch(error => { shell = null; throw error; })
    } });
}
