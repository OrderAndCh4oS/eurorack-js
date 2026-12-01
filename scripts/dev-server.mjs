import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { playablePatchAt } from '../src/js/site/playable-demos.js';
import { playableFile } from './playable-demo-pages.mjs';
import { isSiteRoute, serveSite } from '../server/rendering/site-handler.js';
import { productionHandler } from '../server/handlers/dev-handler.js';
import { staticPageCacheControl, pageDigest } from './lib/static-page-manifest.mjs';

const port = Number(process.env.PORT || 4176);
const origin = `http://127.0.0.1:${port}`;
const root = fileURLToPath(new URL('../dist/', import.meta.url));
const hasPlayablePages = existsSync(resolve(root, 'playable-demos'));
let handler = productionHandler;
if (process.env.EURORACK_TEST_BACKEND === '1') {
    // The test identity provider is never imported by api/* or on Vercel.
    if (process.env.NODE_ENV !== 'test' || process.env.VERCEL) throw new Error('Test backend requires local NODE_ENV=test.');
    const { createTestBackend } = await import('../tests/server/test-backend.js');
    handler = createTestBackend({ baseUrl: origin }).handler;
}
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.wasm': 'application/wasm' };
createServer(async (incoming, outgoing) => {
    try {
        const url = new URL(incoming.url, origin);
        const path = url.pathname;
        const aliases = { '/index.html': '/', '/rack-home.html': '/', '/docs/index.html': '/docs', '/docs/index': '/docs',
            '/patches.html': '/patches', '/privacy': '/privacy-policy', '/terms': '/terms-of-service' };
        const canonical = aliases[path] ?? (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) :
            /^\/(?:docs(?:\/[a-z0-9-]+)*|introduction|privacy-policy|terms-of-service|patches\/modules)\.html$/.test(path)
                ? path.slice(0, -5) : path);
        if (canonical !== path && !path.startsWith('/api/')) {
            outgoing.writeHead(308, { Location: canonical + url.search }); outgoing.end(); return;
        }
        const myPatches = path === '/patches' && url.searchParams.get('view') === 'mine';
        const site = !myPatches && isSiteRoute(path);
        if (site || path.startsWith('/api/') || path.includes('/images/') && path.startsWith('/patches/')) {
            const request = new Request(url, { method: incoming.method, headers: incoming.headers,
                ...(!['GET', 'HEAD'].includes(incoming.method) ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}) });
            const response = await (site ? serveSite(request, handler) : handler(request));
            outgoing.statusCode = response.status;
            for (const [key, value] of response.headers) if (key !== 'set-cookie') outgoing.setHeader(key, value);
            if (response.headers.getSetCookie().length) outgoing.setHeader('set-cookie', response.headers.getSetCookie());
            if (incoming.method === 'HEAD' || !response.body) outgoing.end();
            else Readable.fromWeb(response.body).pipe(outgoing);
            return;
        }
        if (!['GET', 'HEAD'].includes(incoming.method)) { outgoing.writeHead(405); outgoing.end(); return; }
        const demo = hasPlayablePages && path === '/' ? playablePatchAt(url) : null;
        const pathname = demo ? playableFile(demo) : myPatches ? '/patch-library-mine.html' : path === '/' ? '/index.html' :
            /^\/(?:docs(?:\/[a-z0-9-]+)*|introduction|privacy-policy|terms-of-service|patches\/modules)$/.test(path)
                ? path + '.html' : decodeURIComponent(path);
        const file = resolve(root, `.${pathname}`);
        if (!file.startsWith(`${resolve(root)}${sep}`) || !(await stat(file)).isFile()) { outgoing.writeHead(404); outgoing.end(); return; }
        const pagePolicy = staticPageCacheControl(url);
        let body;
        if (pagePolicy) {
            body = await readFile(file);
            const tag = '"' + pageDigest(body) + '"';
            outgoing.setHeader('ETag', tag);
            outgoing.setHeader('Cache-Control', pagePolicy);
            const matched = incoming.headers['if-none-match']?.split(',').some(value =>
                value.trim() === '*' || value.trim().replace(/^W\//, '') === tag);
            if (matched) { outgoing.writeHead(304); outgoing.end(); return; }
        }
        const cacheControl = /^\/js\/app\/(?:rack|patch-start|modules|sampler-kits|demo-patches|processor|theme-mode|tooltip|content-page|patch-detail|email-sign-in|midi-controller|midi-drum-controller)-[a-f0-9]{16}\.js$/.test(pathname) || /^\/styles\/(?:theme|app|midi-tools|email-sign-in)-[a-f0-9]{16}\.css$/.test(pathname) || /^\/fonts\/[^/]+\.[a-f0-9]{8}\.woff2$/.test(pathname) || /^\/patch-previews\/(?:introduction\/)?[a-f0-9]{64}\.webp$/.test(pathname) || /^\/social-cards\/[a-f0-9]{64}\.png$/.test(pathname) || /^\/wasm\/audio-analysis\/audio-analysis-[a-f0-9]{64}\.(?:wasm|js)$/.test(pathname)
            ? 'public, max-age=31536000, immutable' : (pagePolicy ?? 'no-store');
        outgoing.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff' });
        outgoing.end(incoming.method === 'HEAD' ? undefined : body ?? await readFile(file));
    } catch (error) {
        outgoing.writeHead(error.code === 'ENOENT' ? 404 : 500);
        outgoing.end(error.code === 'ENOENT' ? 'Not found.' : 'Unable to serve request.');
    }
}).listen(port, '127.0.0.1', () => console.log(`Eurorack: ${origin}${process.env.EURORACK_TEST_BACKEND === '1' ? ' (isolated test backend)' : ''}`));
