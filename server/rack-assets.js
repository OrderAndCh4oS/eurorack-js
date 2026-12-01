export function rackModulePreloadTag(assets, priority = 'low') {
    const urls = assets ? [assets.rack, assets.modules, assets.processor] : ['/js/app/app.js'];
    const links = urls.map(url => {
        if (!/^\/js\/app\/(?:(?:rack|modules|processor)-[a-f0-9]{16}|app)\.js$/.test(url)) {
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
