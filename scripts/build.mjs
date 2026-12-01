import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { prepareDocs, renderRackHome } from './lib/build-docs.mjs';
import { execFileSync } from 'node:child_process';
import { rackShell } from '../server/rendering/rack-page.js';
import { validateAudioAnalysisAssets } from './audio-analysis-assets.mjs';
import { buildRack, preparePagePreloads, rackEntryHtml } from './lib/build-rack.mjs';
import { buildStyles } from './lib/build-styles.mjs';
import { writePlayableCards, writePlayablePages } from './playable-demo-pages.mjs';
import { writeStaticPageManifest } from './lib/static-page-manifest.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = fileURLToPath(new URL('../dist/', import.meta.url));
await validateAudioAnalysisAssets({root});
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(new URL('../src/', import.meta.url), out, { recursive: true });
// Preview regeneration must work when the demo source has changed but its
// committed image manifest is stale. Normal builds keep that validation strict.
const instrumentOnly = process.argv.includes('--instrument-only');
const cards = instrumentOnly ? {} : await writePlayableCards(root, out);
const { rackInline, ...styles } = await buildStyles(root, out);
const assets = { ...(await buildRack(root, out, cards)), styles };
const raw = rackEntryHtml(await rackShell({ rackCss: rackInline }), assets);
if (instrumentOnly) {
    await writeFile(out + '/index.html', raw);
} else {
    const generated = root + 'web/.generated';
    await rm(generated, { recursive: true, force: true });
    const socialCards = await prepareDocs({ root, out, generated });
    await writeFile(generated + '/rack-assets.json', JSON.stringify(assets));
    const shell = renderRackHome(raw, socialCards['/']);
    await writeFile(generated + '/rack-shell.html', shell);
    const home = shell.replace('</head>', '<meta name="application-origin" content="https://eurorackjs.orderandchaos.xyz"></head>');
    await writeFile(out + '/index.html', home);
    await writePlayablePages(out, home, cards);
    execFileSync(process.execPath, [root + 'node_modules/vite/bin/vite.js', 'build'], {
        cwd: root + 'web', stdio: 'inherit'
    });
}
await preparePagePreloads(out, assets);
await build({
    stdin: {
        contents: "export { createAuthClient } from 'better-auth/client'; export { ulid } from 'ulid'; export { toBlob } from 'html-to-image';",
        resolveDir: root,
        sourcefile: 'cloud-vendor.js'
    },
    outfile: `${out}/vendor/cloud.js`,
    bundle: true, format: 'esm', platform: 'browser', target: ['es2022'],
    minify: true, sourcemap: false, legalComments: 'eof'
});
// Bundle the evaluator's entire dependency graph into a disposable opaque-origin
// iframe. Blob workers inherit the creator's CSP: no network or external scripts.
const worker = await build({
    entryPoints: [`${root}/src/js/patch-script/evaluator-worker.js`],
    bundle: true, format: 'iife', platform: 'browser', target: ['es2022'],
    write: false, minify: true, legalComments: 'none'
});
const sandbox = await build({
    entryPoints: [`${root}/src/js/patch-script/evaluator-sandbox.js`],
    bundle: true, format: 'iife', platform: 'browser', target: ['es2022'],
    define: { __PATCH_WORKER_SOURCE__: JSON.stringify(worker.outputFiles[0].text) },
    write: false, minify: true, legalComments: 'none'
});
const policy = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";
const sandboxScript = sandbox.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
await writeFile(`${out}/patch-script-sandbox.html`, `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Patch evaluator</title></head><body><script>${sandboxScript}</script></body></html>`);
if (!instrumentOnly) {
    const demos = JSON.parse(await readFile(root + 'web/.generated/demo-catalogue.json', 'utf8'));
    await writeStaticPageManifest(out, demos);
}
console.log('Built Eurorack into dist/');
