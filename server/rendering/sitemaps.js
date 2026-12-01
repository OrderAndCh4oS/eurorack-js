export const siteOrigin = 'https://eurorackjs.orderandchaos.xyz';

export function urlSet(origin, paths) {
    const locations = [...new Set(paths)].map(path => {
        const url = new URL(path, origin).href.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        return '  <url><loc>' + url + '</loc></url>';
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        locations.join('\n') + '\n</urlset>\n';
}
