import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { rackModulePreloadTag } from '../server/rendering/rack-assets.js';
import { rewriteStylesheetLinks } from './build-styles.mjs';

async function bundle(root, out, name, entries, options = {}) {
    const input = entries.length === 1
        ? { entryPoints: [join(root, 'src/js', entries[0] + '.js')] }
        : {
            stdin: {
                contents: entries.map(entry => `export * from './${entry}.js';`).join('\n'),
                resolveDir: join(root, 'src/js'),
                sourcefile: name + '.js'
            }
        };
    const result = await build({
        ...input,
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
    // Keep the ~493 KB offline PCM kit payload in its own immutable chunk so
    // editing other DSP modules never busts its cache and HTTP/2 streams both in parallel.
    const samplerKits = await bundle(root, out, 'sampler-kits', ['modules/slice-sampler/factory-kits']);
    const sharedSamplerKits = {
        name: 'shared-sampler-kits',
        setup(builder) {
            builder.onResolve({ filter: /\/factory-kits\.js$/ },
                () => ({ path: samplerKits, external: true }));
        }
    };
    // The UI needs the async manifest while the audio thread needs the static
    // list. Both views use exactly the same definitions, bytes and cache key.
    const modules = await bundle(root, out, 'modules', ['rack/module-manifest', 'rack/core-definitions'], {
        plugins: [sharedSamplerKits]
    });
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
    // Split the built-in demo catalogue and preview manifest (~171 KB pure data)
    // out of rack-*.js for parallel preload and independent cache lifetime.
    const demoPatches = await bundle(root, out, 'demo-patches',
        ['config/test-patches', 'config/test-patch-previews', 'config/module-demos']);
    const sharedDemoPatches = {
        name: 'shared-demo-patches',
        setup(builder) {
            builder.onResolve({ filter: /\/(?:test-patches|test-patch-previews|module-demos)\.js$/ },
                () => ({ path: demoPatches, external: true }));
        }
    };
    const api = ['index', 'rack/registry', 'patch-script/evaluator'];
    const rack = await bundle(root, out, 'rack', ['app/app', ...api], {
        plugins: [sharedStartup, sharedDefinitions, sharedDemoPatches],
        define: { __EURORACK_PROCESSOR_URL__: JSON.stringify(processor), __EURORACK_DEMO_CARDS__: JSON.stringify(playableCards) }
    });
    // Minify and content-hash standalone page entry scripts so render-blocking
    // theme setup and reading pages avoid multi-hop unminified waterfalls.
    const themeMode = await bundle(root, out, 'theme-mode', ['app/theme-mode']);
    const tooltip = await bundle(root, out, 'tooltip', ['ui/control-value-tooltip']);
    const contentPage = await bundle(root, out, 'content-page', ['ui/content-page'], { plugins: [sharedStartup] });
    const patchDetail = await bundle(root, out, 'patch-detail', ['patches/patch-detail'], { plugins: [sharedStartup, sharedDemoPatches] });
    const emailSignIn = await bundle(root, out, 'email-sign-in', ['patches/email-sign-in'], { plugins: [sharedStartup] });
    const midiController = await bundle(root, out, 'midi-controller', ['midi/midi-controller-page']);
    const midiDrumController = await bundle(root, out, 'midi-drum-controller', ['midi/midi-drum-controller-page']);

    // Native imports by embedders, plugins and the editor share the same
    // registry, evaluator iframe and public API objects as the running rack.
    for (const entry of api) {
        const path = 'js/' + entry + '.js';
        const names = Object.keys(await import(pathToFileURL(join(root, 'src', path))));
        await writeFile(join(out, path), `export { ${names.join(', ')} } from '${rack}';\n`);
    }
    return {
        rack, startup, modules, samplerKits, demoPatches, processor,
        themeMode, tooltip, contentPage, patchDetail, emailSignIn, midiController, midiDrumController
    };
}

export function rewriteScriptReferences(html, assets) {
    let output = html;
    if (assets.themeMode) output = output.replaceAll('src="/js/app/theme-mode.js"', `src="${assets.themeMode}"`);
    if (assets.tooltip) {
        output = output.replaceAll('src="/js/ui/control-value-tooltip.js"', `src="${assets.tooltip}"`)
            .replaceAll('src="js/ui/control-value-tooltip.js"', `src="${assets.tooltip}"`);
    }
    if (assets.contentPage) output = output.replaceAll('src="/js/ui/content-page.js"', `src="${assets.contentPage}"`);
    if (assets.emailSignIn) output = output.replaceAll('src="/js/patches/email-sign-in.js"', `src="${assets.emailSignIn}"`);
    if (assets.patchDetail) output = output.replaceAll('src="/js/patches/patch-detail.js"', `src="${assets.patchDetail}"`);
    if (assets.midiController) output = output.replaceAll('src="/js/midi/midi-controller-page.js"', `src="${assets.midiController}"`);
    if (assets.midiDrumController) output = output.replaceAll('src="/js/midi/midi-drum-controller-page.js"', `src="${assets.midiDrumController}"`);
    return output;
}

export function rackEntryHtml(html, assets) {
    const withScripts = rewriteScriptReferences(
        html.replace('<!-- rack-modulepreload -->', rackModulePreloadTag(assets, 'auto'))
            .replace('src="/js/app/app.js"', `src="${assets.rack}"`)
            .replace('src="/js/app/patch-preload.js"', `src="${assets.startup}"`),
        assets
    );
    return rewriteStylesheetLinks(withScripts, assets.styles);
}

export async function preparePagePreloads(out, assets) {
    for (const file of await readdir(out, { recursive: true })) {
        if (!file.endsWith('.html')) continue;
        const path = join(out, file);
        const html = await readFile(path, 'utf8');
        if (html.includes('<!-- rack-modulepreload -->')) {
            const rewritten = rewriteStylesheetLinks(
                rewriteScriptReferences(
                    html.replace('<!-- rack-modulepreload -->', rackModulePreloadTag(assets)),
                    assets
                ),
                assets.styles
            );
            await writeFile(path, rewritten);
        }
    }
}
