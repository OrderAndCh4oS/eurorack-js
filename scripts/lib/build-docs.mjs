import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { Marked } from 'marked';
import { highlightPatchScript } from '../../src/js/patch-script/syntax-highlighter.js';
import { DOCS_PAGES, RACK_HOME } from '../docs-manifest.mjs';
import { socialImageTags, staticPageHead } from '../../src/js/site/static-page-head.js';
import { MODULE_GUIDES, writeModuleSocialCard } from './module-guides.mjs';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../../src/js/rack/module-manifest.js';
import { buildDemoEntries } from '../../src/js/config/module-demos.js';
import { TEST_PATCHES } from '../../src/js/config/test-patches.js';
import { TEST_PATCH_PREVIEWS } from '../../src/js/config/test-patch-previews.js';
import introductionDemo from '../../src/js/config/patches/demo-introduction.js';
import { PATCH_PREVIEW_RENDERER_VERSION } from '../../src/js/previews/patch-preview.js';
import { getSocialCardSourceFingerprint } from '../build-social-cards.mjs';
import { PUBLIC_CATALOGUE_PAGES } from '../../src/js/patches/catalogue-state.js';
import { introductionImageSource, withRackHead } from '../../server/rendering/rack-page.js';

export { DOCS_PAGES } from '../docs-manifest.mjs';
const ORIGIN = 'https://eurorackjs.orderandchaos.xyz';
const REPOSITORY = 'https://github.com/OrderAndCh4oS/eurorack-js/blob/main/';
const published = new Map([...DOCS_PAGES, ...MODULE_GUIDES].map(page => [page.source, page.path]));
export const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

/** Resolve against the Markdown source, not the generated HTML directory. */
export function resolveDocumentLink(href, source) {
    const value = String(href).trim();
    if (!value || /[\u0000-\u001f\u007f\\]/.test(value)) return null;
    if (value.startsWith('#')) return value;
    if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//')) {
        try {
            const url = new URL(value, ORIGIN);
            return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : null;
        } catch { return null; }
    }
    const match = value.match(/^([^?#]*)([?#].*)?$/);
    const filename = match[1], suffix = match[2] || '';
    const resolved = posix.normalize(filename.startsWith('/') ? filename.slice(1) : posix.join(posix.dirname(source), filename));
    if (published.has(resolved)) return published.get(resolved) + suffix;
    if (filename.startsWith('/')) return value;
    // Repository-only references (source, research, archives) remain usable.
    if (resolved.startsWith('../') || resolved === '..') return null;
    return REPOSITORY + resolved.split('/').map(encodeURIComponent).join('/') + suffix;
}

const plainText = tokens => tokens.map(token => token.tokens ? plainText(token.tokens) : token.text || '').join('');
const headingSlug = text => text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-') || 'section';

export function renderMarkdown(markdown, source, { extractHeader = false, demo } = {}) {
    const headings = [], usedIds = new Set();
    let codeCount = 0, tableCount = 0;
    const renderer = {
        paragraph({ tokens }) {
            const [link] = tokens;
            if (demo && tokens.length === 1 && link.type === 'link' && link.href === demo.href) return demo.html;
            return `<p>${this.parser.parseInline(tokens)}</p>\n`;
        },
        heading({ tokens, depth }) {
            const title = plainText(tokens), base = headingSlug(title);
            let id = base, suffix = 0;
            while (usedIds.has(id)) id = `${base}-${++suffix}`;
            usedIds.add(id);
            if (depth === 2 || depth === 3) headings.push({ id, title, depth });
            return `<h${depth} id="${escapeHtml(id)}">${this.parser.parseInline(tokens)}<a class="docs-heading-link" href="#${escapeHtml(id)}" aria-label="Link to ${escapeHtml(title)}">#</a></h${depth}>\n`;
        },
        link({ href, title, tokens }) {
            const content = this.parser.parseInline(tokens), url = resolveDocumentLink(href, source);
            if (!url) return content;
            return `<a href="${escapeHtml(url)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${content}</a>`;
        },
        image({ href, title, text }) {
            const url = resolveDocumentLink(href, source);
            return url ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''} loading="lazy" decoding="async">` : escapeHtml(text);
        },
        html({ text }) {
            // Repository Markdown is trusted, but arbitrary embedded HTML is not
            // part of the public docs format. Keep code inert and omit comments.
            return /^\s*<!--[\s\S]*-->\s*$/.test(text) ? '' : escapeHtml(text);
        },
        code({ text, lang }) {
            const language = (lang || 'text').split(/\s/)[0], id = `docs-code-${++codeCount}`;
            const highlighted = ['js', 'javascript'].includes(language) ? highlightPatchScript(text) : escapeHtml(text);
            return `<div class="docs-code"><div class="docs-code-toolbar"><span>${escapeHtml(language)}</span><button type="button" data-copy-code aria-label="Copy code example ${codeCount}" aria-controls="${id}">Copy</button></div><pre tabindex="0"><code id="${id}" class="language-${escapeHtml(language)}">${highlighted}\n</code></pre></div>\n`;
        },
        table({ header, rows }) {
            const cell = (value, tag) => `<${tag}${tag === 'th' ? ' scope="col"' : ''}${value.align ? ` class="docs-cell-${escapeHtml(value.align)}"` : ''}>${this.parser.parseInline(value.tokens)}</${tag}>`;
            return `<div class="docs-table" tabindex="0" role="region" aria-label="Table ${++tableCount}"><table><thead><tr>${header.map(value => cell(value, 'th')).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(value => cell(value, 'td')).join('')}</tr>`).join('')}</tbody></table></div>\n`;
        }
    };
    const parser = new Marked({ gfm: true, renderer });
    const tokens = parser.lexer(markdown);
    let title = '', intro = '';
    if (extractHeader) {
        if (tokens[0]?.type === 'heading' && tokens[0].depth === 1) title = plainText(tokens.shift().tokens);
        while (tokens[0]?.type === 'space') tokens.shift();
        if (tokens[0]?.type === 'paragraph') intro = parser.parser([tokens.shift()]);
    }
    const html = parser.parser(tokens);
    return { html, headings, title, intro };
}

function renderSiteNavigation(path) {
    const active = path.startsWith('/docs') ? '/docs' : path;
    const patchLinks = [['/', 'Rack'], ['/?new=1', 'New patch'], ['/patches?view=mine', 'My patches'], ['/patches', 'Public patches'], ['/patches/modules', 'Module demos']];
    const siteLinks = [['/introduction', 'Introduction'], ['/docs', 'Docs']];
    const links = entries => entries.map(([href, label]) => `<a href="${escapeHtml(href)}"${href === active ? ' aria-current="page"' : ''}>${label}</a>`).join('');
    return `<nav class="patch-navigation" aria-label="Patch views">
    <div class="patch-view-tabs">${links(patchLinks)}</div>
    <div class="patch-site-links">${links(siteLinks)}</div>
    <div class="patch-account-actions">
        <button type="button" data-theme-mode-toggle aria-pressed="false" hidden>Dark mode</button>
        <button id="patchProfile" type="button" aria-haspopup="dialog" hidden>My profile</button>
        <button id="patchAccount" type="button">Sign in</button>
    </div>
</nav>
<div id="patchNotice" class="patch-notice" role="status" aria-live="polite" hidden></div>`;
}

function renderSocialImageTags(card) {
    return socialImageTags(card, ORIGIN);
}

export async function readSocialCards(root) {
    const manifest = JSON.parse(await readFile(join(root, 'src/social-cards/manifest.json'), 'utf8'));
    if (manifest.sourceFingerprint !== await getSocialCardSourceFingerprint(root)) {
        throw new Error('Social cards are stale. Run npm run build:social-cards, then rebuild.');
    }
    const pages = [RACK_HOME, { path: '/introduction' }, ...DOCS_PAGES, ...Object.values(PUBLIC_CATALOGUE_PAGES)];
    for (const { path } of pages) {
        const card = manifest.cards[path];
        if (!card || !/^[a-f0-9]{64}\.png$/.test(card.file) || card.width !== 1200 || card.height !== 630 || card.mimeType !== 'image/png' || !card.alt) {
            throw new Error(`Missing or invalid social card: ${path}`);
        }
        const image = await readFile(join(root, 'src/social-cards', card.file));
        if (createHash('sha256').update(image).digest('hex') + '.png' !== card.file) throw new Error(`Social card content hash does not match: ${path}`);
    }
    return manifest.cards;
}

function publicPageHead(page, card) {
    return staticPageHead(page, { ...card, url: '/social-cards/' + card.file }, ORIGIN);
}

export function renderRackHome(shell, socialCard) {
    const head = publicPageHead(RACK_HOME, socialCard);
    // Client navigation can restore the rack without exposing another set of
    // literal meta tags to unfurlers scanning the entire shared HTML shell.
    const homeData = JSON.stringify(head).replaceAll('<', '\\u003c');
    return withRackHead(shell, head).replace('</body>', () =>
        '<script type="application/json" id="rackHomeMetadata">' + homeData + '</script></body>');
}

function moduleDemoFigure(page) {
    const { light, dark } = page.preview;
    const name = escapeHtml(page.patch.replace(/^Test - /, ''));
    const url = '/?' + new URLSearchParams({ test: page.patch });
    const html = `<figure class="docs-demo${light.width <= light.height ? ' docs-demo-portrait' : ''}">
        <figcaption><span>${name}</span><a class="docs-demo-open" href="${escapeHtml(url)}">Open in rack <span aria-hidden="true">↗</span></a></figcaption>
        <div class="docs-demo-stage"><img src="/patch-previews/${light.file}" data-dark-srcset="/patch-previews/${dark.file}" width="${light.width}" height="${light.height}" alt="The ${name} patch with the ${escapeHtml(page.panel)} panel and its cables."></div>
    </figure>`;
    return { href: ORIGIN + url, html };
}

export function prepareGuide(page, markdown, socialCard) {
    const { html, headings, intro } = renderMarkdown(markdown, page.source, {
        extractHeader: true, demo: page.patch && moduleDemoFigure(page)
    });
    const collection = page.patch ? MODULE_GUIDES : DOCS_PAGES;
    const index = collection.findIndex(entry => entry.path === page.path);
    const neighbour = entry => entry ? { path: entry.path, title: entry.navTitle } : null;
    return {
        head: publicPageHead(page, socialCard), title: page.title, path: page.path,
        group: page.group, module: Boolean(page.patch), sourceUrl: REPOSITORY + page.source,
        intro: intro || `<p>${escapeHtml(page.description)}</p>`, html, headings,
        previous: neighbour(collection[index - 1]), next: neighbour(collection[index + 1])
    };
}

export async function renderIntroduction(root, socialCard) {
    const introduction = await readFile(join(root, 'src/introduction.html'), 'utf8');
    const preview = JSON.parse(await readFile(join(root, 'src/patch-previews/introduction/manifest.json'), 'utf8'));
    const stateHash = createHash('sha256').update(JSON.stringify(introductionDemo.state)).digest('hex');
    if (preview.stateHash !== stateHash || preview.rendererVersion !== PATCH_PREVIEW_RENDERER_VERSION) {
        throw new Error('Introduction preview is stale. Run npm run build:introduction-preview against the local preview server.');
    }
    for (const variant of [...preview.variants, ...preview.darkVariants]) {
        if (!/^[a-f0-9]{64}\.webp$/.test(variant.file)) throw new Error('Invalid introduction image filename');
        const image = await readFile(join(root, 'src/patch-previews/introduction', variant.file));
        if (createHash('sha256').update(image).digest('hex') + '.webp' !== variant.file) throw new Error('Introduction image content hash does not match');
    }
    // Match the hero's height-constrained rack, grid and padding.
    // Keep the full rack visible without downloading pixels for empty side margins.
    const { attributes, ratio } = introductionImageSource(preview);
    const sizes = `(max-width: 680px) calc(100vw - 50px), (max-width: 980px) min(calc(92vw - 34px), ${Math.ceil(520 * ratio)}px), min(calc(46.1vw - 34px), ${(54 * ratio).toFixed(3)}svh, ${Math.ceil(560 * ratio)}px)`;
    const image = `<img ${attributes} sizes="${sizes}" fetchpriority="high" decoding="async" alt="The EurorackJS demo patch, with its modules and patch cables.">`;
    const replacements = {
        '<!-- SITE_NAVIGATION -->': renderSiteNavigation('/introduction'),
        '<!-- INTRODUCTION_PREVIEW -->': image,
        '{{INTRODUCTION_IMAGE_RATIO}}': String(ratio),
        '<!-- SOCIAL_IMAGE_TAGS -->': renderSocialImageTags(socialCard),
        '{{INTRODUCTION_DEMO_NAME}}': escapeHtml(introductionDemo.name),
        '{{INTRODUCTION_DEMO_DESCRIPTION}}': escapeHtml(introductionDemo.description),
        '{{INTRODUCTION_DEMO_URL}}': '/?demo=introduction'
    };
    let html = introduction;
    for (const [placeholder, value] of Object.entries(replacements)) {
        if (!html.includes(placeholder)) throw new Error(`Introduction placeholder is missing: ${placeholder}`);
        html = html.replaceAll(placeholder, String(value));
    }
    return html;
}

async function prepareLegalPages(root, generated) {
    const policies = [
        { slug: 'privacy-policy', eyebrow: 'Your account. Your patches.', updated: '20 November 2026',
            description: 'How Eurorack JS handles Google and email sign-in, private and public patches, rack images, cookies and analytics.' },
        { slug: 'terms-of-service', eyebrow: 'Play. Save. Share with credit.', updated: '20 November 2026',
            description: 'Terms for using Eurorack JS, saving patches, public sharing and creator attribution.' }
    ];
    const pages = {};
    for (const { slug, ...metadata } of policies) {
        const source = 'docs/legal/' + slug + '.md';
        const markdown = await readFile(join(root, source), 'utf8');
        pages[slug] = {
            ...metadata, path: '/' + slug, canonical: ORIGIN + '/' + slug,
            ...renderMarkdown(markdown, source, { extractHeader: true })
        };
    }
    const sidebar = Object.values(pages).map(({ path, title }) => ({ path, navTitle: title, group: 'Legal' }));
    await writeFile(join(generated, 'legal.json'), JSON.stringify({ pages, sidebar, navigation: renderSiteNavigation('') }));
}

// Prepare repo-owned Markdown and preview assets once. SvelteKit prerenders the
// public routes from these private build inputs without importing DSP or sharp.
export async function prepareDocs({ root, out, generated }) {
    const socialCards = await readSocialCards(root);
    const directory = join(generated, 'docs');
    await mkdir(join(directory, 'guides'), { recursive: true });
    await prepareLegalPages(root, generated);
    for (const page of [...DOCS_PAGES, ...MODULE_GUIDES]) {
        const markdown = await readFile(join(root, page.source), 'utf8');
        const socialCard = page.patch ? await writeModuleSocialCard(page, root, out) : socialCards[page.path];
        const filename = page.patch ? `guides/${page.id}` : page.path.split('/').pop();
        await writeFile(join(directory, filename + '.json'), JSON.stringify(prepareGuide(page, markdown, socialCard)));
    }
    const families = CATEGORY_ORDER.map(key => ({
        key, label: CATEGORY_LABELS[key],
        guides: MODULE_GUIDES.filter(page => page.group === CATEGORY_LABELS[key]).map(page => ({
            id: page.id, title: page.title, path: page.path, description: page.description
        }))
    })).filter(family => family.guides.length);
    const category = new Map(families.flatMap(family => family.guides.map(guide => [guide.id, family.key])));
    const demos = buildDemoEntries(TEST_PATCHES).map(({ name, description, state, guide, catalogueKey }) => {
        const preview = TEST_PATCH_PREVIEWS[name];
        return {
            name, description, guide, catalogueKey, category: category.get(guide?.id), moduleCount: state.modules.length,
            thumbnail: preview?.light.file, darkThumbnail: preview?.dark.file
        };
    });
    await writeFile(join(generated, 'demo-catalogue.json'), JSON.stringify(demos));
    const directoryCard = await writeModuleSocialCard({
        title: 'Module guides', caption: 'Documentation',
        preview: TEST_PATCH_PREVIEWS['Test - Custom Modules'],
        alt: 'EurorackJS module guides with modules from the Custom Modules demo rack.'
    }, root, out);
    await writeFile(join(directory, 'manifest.json'), JSON.stringify({
        navigation: renderSiteNavigation('/docs'), pages: DOCS_PAGES.map(({ path, navTitle, group }) => ({ path, navTitle, group })),
        families, directoryHead: publicPageHead({
            path: '/docs/modules', title: 'Module guides',
            description: 'Browse Eurorack module guides by family, explore each panel and open its playable demo.'
        }, directoryCard)
    }));
    await writeFile(join(out, 'introduction.html'), await renderIntroduction(root, socialCards['/introduction']));
    return socialCards;
}
