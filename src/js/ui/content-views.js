import { enhanceContentPage } from './content-page.js';
import { getStaticPages } from '../patches/static-pages.js';

const PAGE_METADATA = [
    'link[rel~="canonical"]', 'meta[name="description"]', 'meta[name="robots"]',
    'meta[property^="og:"]', 'meta[name^="og:"]',
    'meta[name^="twitter:"]', 'meta[property^="twitter:"]'
].join(',');

function readMetadata(root) {
    return [...root.querySelectorAll(PAGE_METADATA)].map(node => node.cloneNode(true));
}

function replacementFocus(previous, content, focused) {
    if (!previous?.contains(focused)) return null;
    const candidates = [...content.querySelectorAll(focused.localName)];
    if (focused.id) return candidates.find(node => node.id === focused.id);
    if (focused.hasAttribute('href')) return candidates.find(node =>
        node.getAttribute('href') === focused.getAttribute('href') && node.textContent === focused.textContent);
    return candidates[[...previous.querySelectorAll(focused.localName)].indexOf(focused)];
}

export function contentView(location) {
    if (/^\/docs(?:\/(?:modules\/)?[a-z0-9-]+)?\/?$/.test(location.pathname)) return 'docs';
    if (/^\/introduction\/?$/.test(location.pathname)) return 'introduction';
    return null;
}

// Fetch the build-rendered page, keeping the instrument and unsaved work alive.
export class ContentViews {
    constructor({ document, surface, staticPages }) {
        this.document = document;
        this.window = document.defaultView;
        this.surface = surface;
        this.staticPages = staticPages || getStaticPages(document);
        this.pages = new Map();
        this.title = null;
        this.rackMetadata = null;
        const storedHome = document.getElementById('rackHomeMetadata');
        let home = storedHome?.content; // Previously built pages used a template.
        if (storedHome?.type === 'application/json') {
            const template = document.createElement('template');
            template.innerHTML = JSON.parse(storedHome.textContent);
            home = template.content;
        }
        this.homeMetadata = home ? readMetadata(home) : this.window.location.pathname === '/' ? readMetadata(document.head) : [];
        this.homeTitle = home?.querySelector('title')?.textContent || (this.window.location.pathname === '/' ? document.title : '');
        this.window.addEventListener('pageshow', event => {
            if (event.persisted && this.location && contentView(this.location) === 'docs') {
                void this.show(this.location, { restore: true });
            }
        });
    }
    hide() {
        this.request?.abort();
        this.request = null;
        this.location = null;
        if (this.surface) this.surface.hidden = true;
        if (this.rackMetadata !== null) {
            this.replaceMetadata(this.rackMetadata);
            this.rackMetadata = null;
        }
    }
    replaceMetadata(metadata) {
        // Replace just the page-owned tags; scripts, fonts and other head state stay put.
        this.document.head.querySelectorAll(PAGE_METADATA).forEach(node => node.remove());
        this.document.head.append(...metadata.map(node => this.document.importNode(node, true)));
    }
    setRackMetadata(html) {
        if (html === undefined) {
            this.replaceMetadata(this.homeMetadata);
            return;
        }
        const template = this.document.createElement('template');
        template.innerHTML = html;
        this.replaceMetadata(readMetadata(template.content));
    }
    applyMetadata(metadata) {
        if (this.rackMetadata === null) this.rackMetadata = readMetadata(this.document.head);
        this.replaceMetadata(metadata);
    }
    display(path, source, preservePosition) {
        let page = this.pages.get(path);
        if (page?.source !== source) {
            const html = new this.window.DOMParser().parseFromString(source, 'text/html');
            const content = html.querySelector('main[data-content-page]');
            if (!content) throw new Error('Page unavailable');
            page = { source, content, title: html.title || content.dataset.pageTitle, metadata: readMetadata(html.head) };
            this.pages.set(path, page);
        }
        const previous = this.surface.querySelector('main[data-content-page]');
        const same = this.rendered === page && previous;
        if (preservePosition && same) return;
        const scroll = this.surface.scrollTop;
        if (!same && !(previous && this.rendered?.content.isEqualNode(page.content))) {
            const content = this.document.importNode(page.content, true);
            const focused = this.document.activeElement;
            const replacement = preservePosition && replacementFocus(previous, content, focused);
            this.surface.replaceChildren(content);
            enhanceContentPage(content);
            if (replacement) {
                if (focused.hasAttribute('tabindex')) replacement.tabIndex = focused.tabIndex;
                replacement.focus({ preventScroll: true });
            }
        }
        this.rendered = page;
        this.applyMetadata(page.metadata);
        this.title = this.document.title = page.title;
        this.surface.scrollTop = preservePosition ? scroll : 0;
        if (!preservePosition) this.scrollToSection(this.location.hash, true);
        this.surface.removeAttribute('aria-busy');
    }
    async show(location, { restore = false } = {}) {
        if (!this.surface) return;
        // Fetch the heading face alongside the page, without charging rack-only visits.
        void this.document.fonts?.load('700 1em "Space Grotesk"').catch(() => {});
        const url = new URL(location.href);
        const docs = contentView(url) === 'docs';
        if (docs) url.pathname = url.pathname.replace(/\/$/, '');
        const samePath = this.location?.pathname === url.pathname;
        this.location = url;
        this.surface.hidden = false;
        if (samePath && !restore) {
            if (this.surface.querySelector('main[data-content-page]')) {
                if (!url.hash) this.surface.scrollTop = 0;
                this.scrollToSection(url.hash, true);
            }
            return;
        }
        this.request?.abort();
        const request = new this.window.AbortController();
        this.request = request;
        const current = () => this.request === request && !request.signal.aborted;
        let displayed = false;
        let removed = false;
        const display = source => {
            this.display(url.pathname, source, displayed || restore);
            displayed = true;
        };
        const previous = this.pages.get(url.pathname);
        if (previous) display(previous.source);
        else {
            this.title = this.document.title = `${docs ? 'Docs' : 'Introduction'} · Eurorack`;
            this.surface.setAttribute('aria-busy', 'true');
            this.surface.replaceChildren();
        }
        const showLoading = () => {
            if (!current() || displayed || removed) return;
            const loading = this.document.createElement('p');
            loading.className = 'content-status'; loading.textContent = 'Loading…';
            this.surface.replaceChildren(loading);
        };
        // Only the foreground request may replace already visible content.
        // A browser-cache hit can paint while its single fresh read is pending.
        const cached = docs && !previous ? this.staticPages.cached(url.pathname).then(source => {
            if (!current() || displayed || removed) return;
            if (source) display(source); else showLoading();
        }).catch(showLoading) : null;
        try {
            if (docs) {
                const source = await this.staticPages.read(url.pathname);
                if (current()) display(source);
            } else if (!previous) {
                showLoading();
                const timeout = this.window.setTimeout(() => request.abort(), 15000);
                let response;
                try {
                    response = await this.window.fetch(url.pathname, { signal: request.signal });
                } finally {
                    this.window.clearTimeout(timeout);
                }
                if (!response.ok) {
                    const err = new Error('Page unavailable');
                    err.status = response.status;
                    throw err;
                }
                const source = await response.text();
                if (current()) display(source);
            }
        } catch (error) {
            if (error?.name !== 'AbortError') {
                console.warn('Could not load content page', { path: url.pathname, status: error?.status, name: error?.name || 'Error' });
            }
            removed = [404, 410].includes(error.status);
            if (!removed) await cached;
            if (!current()) return;
            if (displayed && !removed) return;
            this.pages.delete(url.pathname);
            this.location = null; this.rendered = null;
            this.applyMetadata([]);
            this.title = this.document.title = `${docs ? 'Docs' : 'Introduction'} · Eurorack`;
            const message = this.document.createElement('div'); message.className = 'content-status';
            const title = this.document.createElement('h1'); title.textContent = 'Could not load this page.';
            const button = this.document.createElement('button'); button.type = 'button'; button.textContent = 'Try again';
            button.addEventListener('click', () => { void this.show(url); });
            message.append(title, button); this.surface.replaceChildren(message);
        } finally {
            if (this.request === request) this.surface.removeAttribute('aria-busy');
        }
    }
    scrollToSection(hash, focusPage = false) {
        let id;
        try { id = decodeURIComponent(hash.slice(1)); } catch { return; }
        const section = id && this.document.getElementById(id);
        const target = section && this.surface.contains(section) ? section : focusPage ? this.surface.querySelector('h1') : null;
        if (!target) return;
        target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
        if (id && section) target.scrollIntoView({ block: 'start' });
    }
}
