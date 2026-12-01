import { catalogueUrl, PUBLIC_CATALOGUE_PAGES } from '../patches/catalogue-state.js';
import socialCards from '../../social-cards/manifest.json' with { type: 'json' };
import { staticPageHead } from './static-page-head.js';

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
    const canonical = new URL('/patches/' + patchId, baseUrl).href;
    const image = publicPatch?.images?.social ? new URL(publicPatch.images.social, canonical).href : null;
    const meta = (property, content, name = false) => `<meta ${name ? 'name' : 'property'}="${property}" content="${escape(content)}">`;
    const tags = [`<title>${escape(title)}</title>`, meta('description', description, true)];
    if (!publicPatch) return [...tags, meta('robots', 'noindex,nofollow', true)].join('\n');
    tags.push(
        `<link rel="canonical" href="${escape(canonical)}">`, meta('robots', 'index,follow,max-image-preview:large', true),
        meta('og:type', 'website'), meta('og:site_name', 'EurorackJS'),
        meta('og:title', title), meta('og:description', description), meta('og:url', canonical),
        meta('twitter:card', image ? 'summary_large_image' : 'summary', true),
        meta('twitter:title', title, true), meta('twitter:description', description, true)
    );
    if (image) {
        const alt = `Rack for ${publicPatch.name}`;
        tags.push(meta('og:image', image), meta('og:image:type', 'image/png'), meta('og:image:width', '1200'),
            meta('og:image:height', '630'), meta('og:image:alt', alt), meta('twitter:image', image, true),
            meta('twitter:image:alt', alt, true));
    }
    return tags.join('\n');
}

export function catalogueHead(state, origin) {
    const page = PUBLIC_CATALOGUE_PAGES[state.view];
    if (!page) return '<title>My patches · Eurorack</title><meta name="description" content="Patches saved in your browser or your account."><meta name="robots" content="noindex,follow">';
    // Each public cursor includes a request-time snapshot, even for the same second page.
    const filtered = state.cursor || state.query || state.category || state.sort === 'popular';
    return staticPageHead({ ...page, path: catalogueUrl(state, origin) }, socialCards.cards[page.path], origin, filtered ? 'noindex,follow' : undefined);
}
