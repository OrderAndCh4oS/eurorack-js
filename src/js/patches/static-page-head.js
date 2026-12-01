const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function socialImageTags(card, origin) {
    if (!card?.file) throw new Error('A social image file is required for published pages.');
    const image = escape(new URL('/social-cards/' + card.file, origin).href);
    const alt = escape(card.alt);
    return `<meta property="og:image" content="${image}"><meta property="og:image:type" content="${escape(card.mimeType)}"><meta property="og:image:width" content="${card.width}"><meta property="og:image:height" content="${card.height}"><meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${image}"><meta name="twitter:image:alt" content="${alt}">`;
}

export function staticPageHead({ title, description, path }, card, origin, robots = 'index, follow, max-image-preview:large') {
    const fullTitle = escape(title + ' · Eurorack');
    const url = escape(new URL(path, origin).href);
    const summary = escape(description);
    return `<title>${fullTitle}</title><meta name="description" content="${summary}">
<meta name="robots" content="${escape(robots)}"><link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="EurorackJS"><meta property="og:locale" content="en_GB"><meta property="og:title" content="${fullTitle}"><meta property="og:description" content="${summary}"><meta property="og:url" content="${url}">
<meta name="twitter:title" content="${fullTitle}"><meta name="twitter:description" content="${summary}">
${socialImageTags(card, origin)}`;
}
