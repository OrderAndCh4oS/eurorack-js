const STYLE_URL = /^\/styles\/(?:theme|app|midi-tools|email-sign-in)-[a-f0-9]{16}\.css$/;
const PRELOAD_MODULE_URL = /^\/js\/app\/(?:(?:rack|modules|sampler-kits|demo-patches|processor|tooltip)-[a-f0-9]{16}|app)\.js$/;
const PAGE_SCRIPT_URL = /^\/js\/app\/(?:theme-mode|patch-detail)-[a-f0-9]{16}\.js$/;

export function rackStyleUrls(assets) {
    if (!assets?.styles) return null;
    const { theme, app } = assets.styles;
    if (!STYLE_URL.test(theme) || !STYLE_URL.test(app)) {
        throw new Error('Invalid rack stylesheet URL');
    }
    return { theme, app };
}

export function rackPageScripts(assets) {
    if (!assets?.themeMode && !assets?.patchDetail) return null;
    const { themeMode, patchDetail } = assets;
    if (!PAGE_SCRIPT_URL.test(themeMode) || !PAGE_SCRIPT_URL.test(patchDetail)) {
        throw new Error('Invalid page script URL');
    }
    return { themeMode, patchDetail };
}

export function rackModulePreloadTag(assets, priority = 'low') {
    const urls = assets
        ? [
            assets.rack,
            assets.modules,
            ...(assets.samplerKits ? [assets.samplerKits] : []),
            ...(assets.demoPatches ? [assets.demoPatches] : []),
            assets.processor,
            ...(priority !== 'auto' && assets.tooltip ? [assets.tooltip] : [])
        ]
        : ['/js/app/app.js'];
    const links = urls.map(url => {
        if (!PRELOAD_MODULE_URL.test(url)) {
            throw new Error('Invalid rack module URL');
        }
        return `<link rel="modulepreload" href="${url}" fetchpriority="${priority === 'auto' ? 'auto' : 'low'}">`;
    }).join('\n');
    // Playable shells already execute this module through #patchPreload.
    if (priority === 'auto') return links;
    const script = assets?.startup ?? '/js/app/patch-preload.js';
    if (!/^\/js\/app\/(?:patch-start-[a-f0-9]{16}|patch-preload)\.js$/.test(script)) throw new Error('Invalid catalogue entry URL');
    return links + `\n<script type="module" async id="cataloguePreload" src="${script}"></script>`;
}
