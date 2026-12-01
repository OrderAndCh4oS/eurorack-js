import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { rackModulePreloadTag } from '../server/rendering/rack-assets.js';

async function bundle(root, out, name, entries, options = {}) {
    const result = await build({
        stdin: { contents: entries.map(entry => `export * from './${entry}.js';`).join('\n'),
            resolveDir: join(root, 'src/js'), sourcefile: name + '.js' },
        bundle: true, format: 'esm', platform: 'browser', target: 'es2022',
        minify: true, write: false, ...options
    });
    const bytes = result.outputFiles[0].contents;
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    const url = `/js/app/${name}-${hash}.js`;
    await writeFile(join(out, url), bytes);
    return url;
}

export async function buildRack(root, out, playableCards) {
    // The UI needs the async manifest while the audio thread needs the static
    // list. Both views use exactly the same definitions, bytes and cache key.
    const modules = await bundle(root, out, 'modules', ['rack/module-manifest', 'rack/core-definitions']);
    const sharedDefinitions = {
        name: 'shared-built-in-modules',
        setup(builder) {
            builder.onResolve({ filter: /\/(?:module-manifest|core-definitions)\.js(?:\?core=[\w-]+)?$/ },
                () => ({ path: modules, external: true }));
        }
    };
    const processor = await bundle(root, out, 'processor', ['audio/worklet/processor'], { plugins: [sharedDefinitions] });
    const startup = await bundle(root, out, 'patch-start',
        ['app/patch-preload', 'patches/cloud-client', 'patches/patch-card-preload', 'patches/public-catalogue', 'patches/static-pages']);
    // Both scripts use the same in-memory preloads, including on the first
    // visit when the large instrument is still being transferred.
    const sharedStartup = {
        name: 'shared-patch-startup',
        setup(builder) {
            builder.onResolve({ filter: /\/(?:patch-preload|cloud-client|patch-card-preload|public-catalogue|static-pages)\.js$/ },
                () => ({ path: startup, external: true }));
        }
    };
    const api = ['index', 'rack/registry', 'patch-script/evaluator'];
    const rack = await bundle(root, out, 'rack', ['app/app', ...api], {
        plugins: [sharedStartup, sharedDefinitions],
        define: { __EURORACK_PROCESSOR_URL__: JSON.stringify(processor), __EURORACK_DEMO_CARDS__: JSON.stringify(playableCards) }
    });
    // Native imports by embedders, plugins and the editor share the same
    // registry, evaluator iframe and public API objects as the running rack.
    for (const entry of api) {
        const path = 'js/' + entry + '.js';
        const names = Object.keys(await import(pathToFileURL(join(root, 'src', path))));
        await writeFile(join(out, path), `export { ${names.join(', ')} } from '${rack}';\n`);
    }
    return { rack, startup, modules, processor };
}

export function rackEntryHtml(html, assets) {
    return html.replace('<!-- rack-modulepreload -->', rackModulePreloadTag(assets, 'auto'))
        .replace('src="/js/app/app.js"', `src="${assets.rack}"`)
        .replace('src="/js/app/patch-preload.js"', `src="${assets.startup}"`);
}

export async function preparePagePreloads(out, assets) {
    for (const file of await readdir(out, { recursive: true })) {
        if (!file.endsWith('.html')) continue;
        const path = join(out, file);
        const html = await readFile(path, 'utf8');
        if (html.includes('<!-- rack-modulepreload -->')) {
            await writeFile(path, html.replace('<!-- rack-modulepreload -->', rackModulePreloadTag(assets)));
        }
    }
}
