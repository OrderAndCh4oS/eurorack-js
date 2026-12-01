import { readFile } from 'node:fs/promises';

export const RACK_CSS_PARTIALS = [
    'controls.css',
    'layout.css',
    'industrial-chrome.css',
    'industrial-hardware.css'
];

export async function readRackCss() {
    const parts = await Promise.all(
        RACK_CSS_PARTIALS.map(file => readFile(new URL(`../../src/styles/rack/${file}`, import.meta.url), 'utf8'))
    );
    return parts.map(part => part.trimEnd()).join('\n\n') + '\n';
}

export function introductionImageSource({ variants, darkVariants }) {
    const path = variant => `/patch-previews/introduction/${variant.file}`;
    const fallback = variants.find(variant => variant.width === 1280);
    if (!fallback || !variants.some(variant => variant.width >= 1920)) throw new Error('Introduction needs 1280px and 1920px image variants');
    const srcset = images => [...images].sort((a, b) => a.width - b.width).map(variant => `${path(variant)} ${variant.width}w`).join(', ');
    return {
        attributes: `src="${path(fallback)}" srcset="${srcset(variants)}" data-dark-srcset="${srcset(darkVariants)}" width="${fallback.width}" height="${fallback.height}"`,
        ratio: fallback.width / fallback.height
    };
}

export function inlineRackStyles(html, rackCss) {
    const styleSlot = '<!-- rack-core-css -->';
    if (!html.includes(styleSlot)) throw new Error('Rack shell is missing its core stylesheet slot.');
    return html.replace(styleSlot, () => `<style>\n${rackCss.trimEnd()}\n    </style>`);
}

let shell;
export function rackShell(options) {
    if (options?.rackCss !== undefined) {
        return Promise.all([
            readFile(new URL('../../src/index.html', import.meta.url), 'utf8'),
            readFile(new URL('../../src/patch-previews/introduction/manifest.json', import.meta.url), 'utf8')
        ]).then(([html, manifest]) => {
            const { attributes } = introductionImageSource(JSON.parse(manifest));
            return inlineRackStyles(html, options.rackCss).replace('data-demo-image', attributes);
        });
    }
    shell ||= Promise.all([
        readFile(new URL('../../src/index.html', import.meta.url), 'utf8'),
        readRackCss(),
        readFile(new URL('../../src/patch-previews/introduction/manifest.json', import.meta.url), 'utf8')
    ]).then(([html, rackCss, manifest]) => {
        const { attributes } = introductionImageSource(JSON.parse(manifest));
        return inlineRackStyles(html, rackCss).replace('data-demo-image', attributes);
    }).catch(error => {
        shell = null;
        throw error;
    });
    return shell;
}

export function withRackHead(html, head) {
    const slot = /<!-- rack-page-metadata -->[\s\S]*?<!-- \/rack-page-metadata -->/;
    if (!slot.test(html)) throw new Error('Rack shell is missing its page metadata slot.');
    return html.replace(slot, () => `<!-- rack-page-metadata -->\n${head}\n<!-- /rack-page-metadata -->`);
}
