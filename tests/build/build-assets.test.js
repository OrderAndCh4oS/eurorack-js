// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { rewriteStylesheetLinks } from '../../scripts/lib/build-styles.mjs';
import { rewriteScriptReferences } from '../../scripts/lib/build-rack.mjs';
import { rackModulePreloadTag, rackPageScripts, rackStyleUrls } from '../../server/rendering/rack-assets.js';
import { patchHtml } from '../../server/rendering/html.js';

const hex = char => char.repeat(16);
const sampleAssets = {
    rack: `/js/app/rack-${hex('1')}.js`,
    startup: `/js/app/patch-start-${hex('2')}.js`,
    modules: `/js/app/modules-${hex('3')}.js`,
    samplerKits: `/js/app/sampler-kits-${hex('4')}.js`,
    demoPatches: `/js/app/demo-patches-${hex('5')}.js`,
    processor: `/js/app/processor-${hex('6')}.js`,
    themeMode: `/js/app/theme-mode-${hex('7')}.js`,
    tooltip: `/js/app/tooltip-${hex('8')}.js`,
    contentPage: `/js/app/content-page-${hex('9')}.js`,
    patchDetail: `/js/app/patch-detail-${hex('a')}.js`,
    emailSignIn: `/js/app/email-sign-in-${hex('b')}.js`,
    midiController: `/js/app/midi-controller-${hex('c')}.js`,
    midiDrumController: `/js/app/midi-drum-controller-${hex('1')}.js`,
    styles: {
        theme: `/styles/theme-${hex('d')}.css`,
        app: `/styles/app-${hex('e')}.css`,
        midiTools: `/styles/midi-tools-${hex('f')}.css`,
        emailSignIn: `/styles/email-sign-in-${hex('0')}.css`
    }
};

describe('build asset bundling and preload contracts', () => {
    it('rewrites rack, reading, midi and legal stylesheets in cascade order with zero unhashed links left', () => {
        const rackHtml = `
            <link rel="stylesheet" href="/styles/industrial-theme.css">
            <script type="module" blocking="render" src="/js/app/theme-mode.js"></script>
            <link rel="stylesheet" href="/styles/patch-workbench.css">
            <link rel="stylesheet" href="/styles/control-value-tooltip.css">
            <style>.rack{}</style>
            <link rel="stylesheet" href="/styles/patch-library.css">
            <link rel="stylesheet" href="/styles/rack-debugger.css">
            <link rel="stylesheet" href="/styles/rack-analysis.css">
            <link rel="stylesheet" href="/styles/site.css">
            <link rel="stylesheet" href="/styles/docs.css">
            <link rel="stylesheet" href="/styles/marketing.css">
            <link rel="stylesheet" href="/styles/rack-player.css">`;
        const rewrittenRack = rewriteStylesheetLinks(rackHtml, sampleAssets.styles);
        expect(rewrittenRack.indexOf(sampleAssets.styles.theme)).toBeLessThan(rewrittenRack.indexOf('<style>'));
        expect(rewrittenRack.indexOf('<style>')).toBeLessThan(rewrittenRack.indexOf(sampleAssets.styles.app));
        expect(rewrittenRack.match(/rel="stylesheet"/g)).toHaveLength(2);

        const docsHtml = `
            <link rel="stylesheet" href="/styles/industrial-theme.css" />
            <link rel="stylesheet" href="/styles/patch-library.css" />
            <link rel="stylesheet" href="/styles/site.css" />
            <link rel="stylesheet" href="/styles/docs.css" />`;
        const rewrittenDocs = rewriteStylesheetLinks(docsHtml, sampleAssets.styles);
        expect(rewrittenDocs).toContain(`href="${sampleAssets.styles.theme}"`);
        expect(rewrittenDocs).toContain(`href="${sampleAssets.styles.app}"`);
        expect(rewrittenDocs.match(/rel="stylesheet"/g)).toHaveLength(2);

        const midiHtml = `
            <link rel="stylesheet" href="/styles/industrial-theme.css">
            <link rel="stylesheet" href="/styles/midi-tools.css">
            <link rel="stylesheet" href="/styles/control-value-tooltip.css">`;
        const rewrittenMidi = rewriteStylesheetLinks(midiHtml, sampleAssets.styles);
        expect(rewrittenMidi).toContain(`href="${sampleAssets.styles.midiTools}"`);
        expect(rewrittenMidi).toContain(`<link rel="prefetch" as="style" href="${sampleAssets.styles.app}">`);

        const emailHtml = `
            <link rel="stylesheet" href="/styles/industrial-theme.css">
            <link rel="stylesheet" href="/styles/site.css">
            <link rel="stylesheet" href="/styles/email-sign-in.css">`;
        const rewrittenEmail = rewriteStylesheetLinks(emailHtml, sampleAssets.styles);
        expect(rewrittenEmail).toContain(`href="${sampleAssets.styles.emailSignIn}"`);
        expect(rewrittenEmail).toContain(`<link rel="prefetch" as="style" href="${sampleAssets.styles.app}">`);

        expect(() => rewriteStylesheetLinks('<link rel="stylesheet" href="/styles/unknown.css">', sampleAssets.styles))
            .toThrow(/Unhashed stylesheet/);
    });

    it('rewrites standalone page scripts and midi tool imports to hashed bundles', () => {
        const html = [
            '<script type="module" blocking="render" src="/js/app/theme-mode.js"></script>',
            '<script type="module" src="js/ui/control-value-tooltip.js"></script>',
            '<script type="module" src="/js/ui/content-page.js"></script>',
            '<script type="module" src="/js/patches/email-sign-in.js"></script>',
            '<script type="module" src="/js/midi/midi-controller-page.js"></script>',
            '<script type="module" src="/js/midi/midi-drum-controller-page.js"></script>'
        ].join('\n');
        const rewritten = rewriteScriptReferences(html, sampleAssets);
        expect(rewritten).toContain(sampleAssets.themeMode);
        expect(rewritten).toContain(sampleAssets.tooltip);
        expect(rewritten).toContain(sampleAssets.contentPage);
        expect(rewritten).toContain(sampleAssets.emailSignIn);
        expect(rewritten).toContain(sampleAssets.midiController);
        expect(rewritten).toContain(sampleAssets.midiDrumController);
    });

    it('emits modulepreload tags for split chunks and validates hashed style and script URLs', () => {
        const rackTags = rackModulePreloadTag(sampleAssets, 'auto');
        for (const url of [sampleAssets.rack, sampleAssets.modules, sampleAssets.samplerKits, sampleAssets.demoPatches, sampleAssets.processor]) {
            expect(rackTags).toContain(`href="${url}" fetchpriority="auto"`);
        }
        expect(rackTags).not.toContain('cataloguePreload');

        const pageTags = rackModulePreloadTag(sampleAssets, 'low');
        for (const url of [sampleAssets.rack, sampleAssets.modules, sampleAssets.samplerKits, sampleAssets.demoPatches, sampleAssets.processor, sampleAssets.tooltip]) {
            expect(pageTags).toContain(`href="${url}" fetchpriority="low"`);
        }
        expect(pageTags).toContain(`id="cataloguePreload" src="${sampleAssets.startup}"`);

        expect(rackStyleUrls(sampleAssets)).toEqual({ theme: sampleAssets.styles.theme, app: sampleAssets.styles.app });
        expect(rackPageScripts(sampleAssets)).toEqual({ themeMode: sampleAssets.themeMode, patchDetail: sampleAssets.patchDetail });
        expect(() => rackStyleUrls({ styles: { theme: '/styles/bad.css', app: sampleAssets.styles.app } })).toThrow(/Invalid rack stylesheet/);
        expect(() => rackPageScripts({ themeMode: '/js/app/theme-mode.js', patchDetail: sampleAssets.patchDetail })).toThrow(/Invalid page script/);

        const detailHtml = patchHtml(null, 'https://rack.example', '01ARZ3NDEKTSV4RRFFQ69G5FAV', 404, sampleAssets);
        expect(detailHtml).toContain(`href="${sampleAssets.styles.theme}"`);
        expect(detailHtml).toContain(`href="${sampleAssets.styles.app}"`);
        expect(detailHtml).toContain(`src="${sampleAssets.themeMode}"`);
        expect(detailHtml).toContain(`src="${sampleAssets.patchDetail}"`);
    });

    it('declares matching immutable cache headers in vercel.json and scripts/dev-server.mjs', async () => {
        const vercel = JSON.parse(await readFile('vercel.json', 'utf8'));
        const devServer = await readFile('scripts/dev-server.mjs', 'utf8');
        const jsHeader = vercel.headers.find(rule => rule.source.startsWith('/js/app/'));
        const cssHeader = vercel.headers.find(rule => rule.source.startsWith('/styles/'));
        const sitemapHeader = vercel.headers.find(rule => rule.source === '/sitemap.xml');
        expect(jsHeader.headers).toContainEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' });
        expect(cssHeader.headers).toContainEqual({ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' });
        expect(sitemapHeader.headers).toContainEqual({ key: 'Content-Type', value: 'application/xml; charset=utf-8' });
        expect(sitemapHeader.headers).toContainEqual({ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' });
        for (const name of ['rack', 'patch-start', 'modules', 'sampler-kits', 'demo-patches', 'processor', 'theme-mode', 'tooltip', 'content-page', 'patch-detail', 'email-sign-in', 'midi-controller', 'midi-drum-controller']) {
            expect(jsHeader.source).toContain(name);
            expect(devServer).toContain(name);
        }
        for (const name of ['theme', 'app', 'midi-tools', 'email-sign-in']) {
            expect(cssHeader.source).toContain(name);
            expect(devServer).toContain(name);
        }
    });
});
