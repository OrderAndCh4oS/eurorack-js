export function rackModulePreloadTag(assets, priority = 'low') {
    const urls = assets ? [assets.rack, assets.modules, assets.processor] : ['/js/app/app.js'];
    return urls.map(url => {
        if (!/^\/js\/app\/(?:(?:rack|modules|processor)-[a-f0-9]{16}|app)\.js$/.test(url)) {
            throw new Error('Invalid rack module URL');
        }
        return `<link rel="modulepreload" href="${url}" fetchpriority="${priority === 'auto' ? 'auto' : 'low'}">`;
    }).join('\n');
}
