import { catalogueUrl } from './catalogue-state.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SOCIAL_DESCRIPTION_LIMIT = 200;
let words;
const singleLine = value => String(value ?? '').replace(/\s+/gu, ' ').trim();

function shorten(text, limit) {
    if (text.length <= limit) return text;
    // Older browsers still run the rack and can truncate on whitespace.
    if (typeof Intl.Segmenter === 'function') words ||= new Intl.Segmenter(undefined, { granularity: 'word' });
    const parts = words ? words.segment(text) : text.matchAll(/\s+|\S+/gu);
    let summary = '';
    for (const part of parts) {
        const segment = part.segment ?? part[0];
        if (summary.length + segment.length > limit - 1) break;
        summary += segment;
    }
    return `${summary.trimEnd().replace(/[.,;:!?—–-]+$/u, '').trimEnd()}…`;
}

function socialDescription(patch) {
    const author = singleLine(patch.authorName);
    const original = patch.provenance?.parentId ? singleLine(patch.provenance.originalCreatorName) : '';
    const credit = shorten(`By ${author}${original ? `. Original by ${original}` : ''}.`, SOCIAL_DESCRIPTION_LIMIT);
    const description = singleLine(patch.description);
    const remaining = SOCIAL_DESCRIPTION_LIMIT - credit.length - 3;
    if (!description || remaining < 2) return credit;
    const summary = shorten(description, remaining);
    return summary === '…' ? credit : `${summary} — ${credit}`;
}

export function patchHead(patch, baseUrl, patchId) {
    const publicPatch = patch?.visibility === 'public' ? patch : null;
    const title = publicPatch ? `${patch.name} · Eurorack` : 'Saved patch · Eurorack';
    const description = publicPatch ? socialDescription(publicPatch) : 'Sign in to view this patch.';
    const canonical = `${baseUrl}/patches/${patchId}`;
    const image = publicPatch?.images?.social ? `${baseUrl}${patch.images.social}` : null;
    const meta = (property, content, name = false) => `<meta ${name ? 'name' : 'property'}="${property}" content="${escape(content)}">`;
    return `<title>${escape(title)}</title>${meta('description', description, true)}
${publicPatch ? `<link rel="canonical" href="${escape(canonical)}">${meta('og:type', 'website')}${meta('og:site_name', 'Eurorack')}${meta('og:title', title)}${meta('og:description', description)}${meta('og:url', canonical)}${meta('twitter:card', image ? 'summary_large_image' : 'summary', true)}${meta('twitter:title', title, true)}${meta('twitter:description', description, true)}${image ? `${meta('og:image', image)}${meta('og:image:width', '1200')}${meta('og:image:height', '630')}${meta('og:image:alt', `Rack for ${patch.name}`)}${meta('twitter:image', image, true)}${meta('twitter:image:alt', `Rack for ${patch.name}`, true)}` : ''}` : meta('robots', 'noindex,nofollow', true)}`;
}

const catalogues = {
    public: ['Public patches', 'Explore shared Eurorack patches. Open a rack to hear it and play its controls.'],
    mine: ['My patches', 'Patches saved in your browser or your account.'],
    tests: ['Module demos', 'Explore Eurorack modules through playable patches and listening guides.']
};

export function catalogueHead(state, origin) {
    const [name, description] = catalogues[state.view];
    const title = name + ' · Eurorack';
    const canonical = catalogueUrl(state, origin);
    // Each public cursor includes a request-time snapshot, even for the same second page.
    const index = state.view !== 'mine' && !state.cursor && !state.query && !state.category && state.sort !== 'popular';
    const tags = [
        `<title>${title}</title>`,
        `<meta name="description" content="${description}">`,
        `<meta name="robots" content="${index ? 'index,follow' : 'noindex,follow'}">`
    ];
    if (state.view !== 'mine') {
        tags.push(`<link rel="canonical" href="${escape(canonical)}">`,
            `<meta property="og:title" content="${title}">`,
            `<meta property="og:description" content="${description}">`,
            `<meta property="og:url" content="${escape(canonical)}">`);
    }
    return tags.join('\n');
}
