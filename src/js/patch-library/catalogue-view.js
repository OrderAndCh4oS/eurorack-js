import { TEST_PATCHES } from '../config/test-patches.js';
import { buildDemoEntries, MODULE_DEMOS } from '../config/module-demos.js';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../rack/module-manifest.js';
import { catalogueUrl, paginateLocalPatches } from '../patches/catalogue-state.js';
import { LIBRARY_VIEWS, element, plural, sourceLabel } from './helpers.js';

const demoEntries = buildDemoEntries(TEST_PATCHES);

export function renderCatalogueView(library, { preserveFocus = true, previewImages } = {}) {
    if (!library.surface || !LIBRARY_VIEWS[library.view]) return;
    if (library.serverCatalogueLocation === library.window.location.href && library.surface.dataset.serverCatalogue === library.view) {
        // The server form can already be in use while the instrument is starting.
        const query = library.surface.querySelector('input[name="q"]');
        if (query && query.value !== query.defaultValue) library.searchDraft = query.value;
        preserveFocus = true;
        if (library.view === 'public' && !library.displayingPublicPage && (library.cloudLoading || library.listLoading.public || library.listErrors.public || !library.config.enabled)) {
            library.surface.setAttribute('aria-busy', String(!!(library.cloudLoading || library.listLoading.public)));
            return;
        }
    }
    library.serverCatalogueLocation = null;
    delete library.surface.dataset.serverCatalogue;
    const focused = preserveFocus && library.surface.contains(library.document.activeElement) ? library.document.activeElement : null;
    const focusName = ['q', 'category', 'sort', 'period'].includes(focused?.name) ? focused.name : null;
    const searchDraft = focusName === 'q' ? { value: focused.value, start: focused.selectionStart, end: focused.selectionEnd } : null;
    library.observer?.disconnect();
    library.previewAbort?.abort();
    library.previewAbort = new AbortController();
    library.surface.replaceChildren();

    const [title, intro] = LIBRARY_VIEWS[library.view];
    const header = element(library.document, 'header', undefined, 'patch-library-header');
    const heading = element(library.document, 'div');
    heading.append(element(library.document, 'h1', title), element(library.document, 'p', intro, 'patch-library-intro'));
    header.append(heading);

    const controls = element(library.document, 'div', undefined, 'patch-library-controls');
    const form = element(library.document, 'form', undefined, 'patch-library-search');
    const input = element(library.document, 'input');
    input.type = 'search';
    input.name = 'q';
    input.maxLength = 100;
    input.placeholder = `Search ${title.toLowerCase()}`;
    input.setAttribute('aria-label', input.placeholder);
    input.value = library.searchDraft ?? library.query;
    input.addEventListener('input', () => { library.searchDraft = input.value; });
    const button = element(library.document, 'button', 'Search');
    button.type = 'submit';
    form.append(input, button);
    form.addEventListener('submit', event => {
        event.preventDefault();
        library.navigateCatalogue({ query: input.value.trim().slice(0, 100) });
    });
    controls.append(form);

    if (library.view === 'public' || library.view === 'tests') {
        const filters = element(library.document, 'div', undefined, 'patch-library-filters');
        const select = (labelText, name, options, value) => {
            const label = element(library.document, 'label', labelText);
            const field = element(library.document, 'select');
            field.name = name;
            for (const [key, text] of options) {
                const option = element(library.document, 'option', text);
                option.value = key;
                field.append(option);
            }
            field.value = value;
            label.append(field);
            filters.append(label);
            field.addEventListener('change', () => library.navigateCatalogue({ [name]: field.value }));
        };
        if (library.view === 'tests') {
            const available = new Set(MODULE_DEMOS.map(guide => library.app.host.registry?.get(guide.id)?.category));
            const options = CATEGORY_ORDER.filter(key => available.has(key)).map(key => [key, CATEGORY_LABELS[key]]);
            select('Module family', 'category', [['', 'All families'], ...options], library.category || '');
        } else {
            select('Sort by', 'sort', [['newest', 'Newest'], ['popular', 'Most popular']], library.sort);
            if (library.sort === 'popular') {
                select('Time period', 'period', [['all', 'All time'], ['day', 'Past day'], ['week', 'Past week'], ['month', 'Past month'], ['year', 'Past year']], library.period);
            }
        }
        controls.append(filters);
    }

    header.append(controls);
    library.surface.append(header);

    if (library.view === 'tests') {
        const records = library.category ? demoEntries.filter(record => record.guide && library.app.host.registry?.get(record.guide.id)?.category === library.category) : demoEntries;
        library.localSection('Guides and demo patches', records, 'tests', 'cursor');
    }
    if (library.view === 'mine') {
        try { library.localSection('This browser', library.local.list(), 'local', 'localCursor'); }
        catch (error) { library.section('This browser', [], error.message); }
        library.cloudSection('My account', 'account', library.user ? library.query ? 'No matching patches.' : 'No patches saved to your account.' : library.config.enabled ? 'Sign in to save patches across devices.' : 'Account saving is unavailable. Try again later.', previewImages);
    }
    if (library.view === 'public') {
        library.cloudSection('Shared racks', 'public', library.config.enabled || library.displayingPublicPage ? library.query ? 'No matching patches.' : 'No public patches yet.' : 'Public patches are unavailable. Try again later.', previewImages);
    }

    library.surface.setAttribute('aria-busy', String(!!((library.cloudLoading && ['public', 'mine'].includes(library.view)) || library.listLoading[library.view === 'public' ? 'public' : library.view === 'mine' ? 'account' : 'tests'])));

    const footer = element(library.document, 'footer', undefined, 'patch-library-footer');
    const legal = element(library.document, 'nav');
    legal.setAttribute('aria-label', 'Legal');
    legal.append(element(library.document, 'span', 'Eurorack · A modular synthesizer in your browser', 'footer-about'));
    for (const [path, label] of [['/privacy-policy', 'Privacy'], ['/terms-of-service', 'Terms']]) {
        const link = element(library.document, 'a', label);
        link.href = path;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        legal.append(link);
    }
    footer.append(legal);
    library.surface.append(footer);

    if (focusName) {
        const field = library.surface.querySelector(`[name="${focusName}"]`);
        if (field && searchDraft) {
            field.value = searchDraft.value;
            field.setSelectionRange(searchDraft.start, searchDraft.end);
        }
        field?.focus({ preventScroll: true });
    }
}

export function renderLocalSection(library, title, records, kind, cursorKey) {
    try {
        const page = paginateLocalPatches(records, { query: library.query, category: kind === 'tests' ? library.category : '', cursor: library[cursorKey], kind });
        library.section(title, page.patches, library.query ? 'No matching patches.' : kind === 'local' ? 'No patches saved in this browser.' : 'No patches found.', page, cursorKey);
        if (kind === 'local' && page.patches.length) void library.cacheLocalListPreviews(page.patches, library.previewAbort.signal);
    } catch (error) {
        const section = library.section(title, [], error.message);
        if (error.code === 'invalid_cursor') section.append(library.pageLink('First page', cursorKey, null));
    }
}

export function renderCloudSection(library, title, list, empty, previewImages) {
    const error = library.listErrors[list];
    const loading = !(list === 'public' && library.displayingPublicPage) && (library.cloudLoading || library.listLoading[list]);
    const section = library.section(title, library[`${list}Patches`], error ? 'Could not load patches. Try again.' : loading ? 'Loading patches…' : empty, library.listPages[list], 'cursor', previewImages);
    const status = element(library.document, 'p', library.previewStatus || '', 'patch-preview-status');
    status.setAttribute('role', 'status');
    status.hidden = !library.previewStatus;
    // Repair progress is announced without moving the gallery readers are browsing.
    section.append(status);
    if (error) {
        if (library[`${list}Patches`].length) {
            const stale = element(library.document, 'p', list === 'public' ? 'Showing the saved public list. Could not refresh patches.' : 'Showing your saved list. Could not refresh patches.');
            stale.setAttribute('role', 'status');
            status.after(stale);
        }
        section.append(library.button('Try again', () => library.fetchList(list === 'public')));
        if (library.cursor) section.append(library.pageLink('First page', 'cursor', null));
    } else if (library.cursor && !loading && !library[`${list}Patches`].length && (list === 'public' || library.user)) {
        section.append(library.pageLink('First page', 'cursor', null));
    }
}

export function createPageLink(library, label, cursorKey, cursor, relation) {
    const link = element(library.document, 'a', label, 'patch-button');
    if (relation) link.rel = relation;
    link.href = catalogueUrl({ ...library.catalogueState(), [cursorKey]: cursor }, library.window.location.origin);
    link.addEventListener('click', event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        library.navigateCatalogue({ [cursorKey]: cursor });
    });
    return link;
}

export function renderSection(library, title, records, empty, page = {}, cursorKey = 'cursor', previewImages) {
    const section = element(library.document, 'section', undefined, 'patch-library-section');
    section.append(element(library.document, 'h2', `${title}${records.length ? ` · ${records.length}` : ''}`));
    if (!records.length) section.append(element(library.document, 'p', empty, 'patch-empty'));
    else {
        const grid = element(library.document, 'div', undefined, 'patch-grid');
        records.forEach(record => grid.append(library.entry(record, previewImages)));
        section.append(grid);
    }
    if (page.previousCursor || page.nextCursor) {
        const navigation = element(library.document, 'nav', undefined, 'patch-pagination');
        navigation.setAttribute('aria-label', `${title} pages`);
        if (page.previousCursor) navigation.append(library.pageLink('Previous', cursorKey, page.previousCursor, 'prev'));
        if (page.nextCursor) navigation.append(library.pageLink('Next', cursorKey, page.nextCursor, 'next'));
        section.append(navigation);
    }
    library.surface.append(section);
    return section;
}

export function renderPatchCard(library, record, previewImages) {
    const card = element(library.document, 'article', undefined, 'patch-entry');
    card.dataset.patchName = record.name;
    card.dataset.patchSource = record.source;
    if (record.id) card.dataset.patchId = record.id;
    if (record.revision) card.dataset.patchRevision = record.revision;
    if (record.guide) card.dataset.moduleGuide = record.guide.id;
    if (record.visibility) card.dataset.patchVisibility = record.visibility;

    const href = record.guide ? `/docs/modules/${record.guide.id}`
        : record.source === 'cloud' && record.visibility === 'public' ? `/patches/${encodeURIComponent(record.id)}` : null;
    const frame = element(library.document, href ? 'a' : 'div', undefined, 'patch-preview-frame');
    if (href) {
        frame.href = href;
        frame.setAttribute('aria-label', record.guide ? `Read the ${record.guide.title} guide` : `Open ${record.name} in rack`);
        frame.tabIndex = -1; // The title is the keyboard link to the same destination.
    }
    frame.append(element(library.document, 'span', 'Rack preview', 'patch-preview-placeholder'));
    if (record.images?.thumbnail) library.showCloudPreview(frame, record, previewImages?.get(record.id));
    else if (record.state) library.observePreview(frame, record);
    card.append(frame);

    const caption = element(library.document, 'div', undefined, 'patch-entry-caption');
    const meta = element(library.document, 'div', undefined, 'patch-entry-meta');
    const category = record.guide && library.app.host.registry?.get(record.guide.id)?.category;
    meta.append(
        element(library.document, 'span', CATEGORY_LABELS[category] || sourceLabel(record)),
        element(library.document, 'span', plural(record.moduleCount ?? record.state?.modules?.length ?? 0, 'module'))
    );
    const title = element(library.document, 'h3');
    if (href) {
        const link = element(library.document, 'a', record.guide?.title || record.name);
        link.href = href;
        title.append(link);
    } else title.textContent = record.name;
    caption.append(meta, title);
    if (record.authorName) caption.append(element(library.document, 'p', `${record.canEdit ? 'By you' : `By ${record.authorName}`}`));
    const description = record.guide?.intro || record.description;
    if (description) caption.append(element(library.document, 'p', description));
    if (library.view === 'public' && library.sort === 'popular' && library.period !== 'all' && Number.isInteger(record.popularityCount)) {
        caption.append(element(library.document, 'p', `${plural(record.popularityCount, 'thumbs-up')} in the past ${library.period}.`, 'patch-popularity'));
    }
    if (record.provenance?.parentId) {
        caption.append(element(library.document, 'p', `Original by ${record.provenance.originalCreatorName}${record.source === 'local' ? ' (imported credit)' : ''}`));
        if (record.provenance.parentAvailable && record.source === 'cloud') {
            const link = element(library.document, 'a', 'Source patch');
            link.href = `/patches/${encodeURIComponent(record.provenance.parentId)}`;
            caption.append(link);
        }
    }
    card.append(caption);

    const actions = element(library.document, 'div', undefined, 'patch-entry-actions');
    actions.append(
        library.button('Open in rack', () => library.run(() => library.open(record)), 'primary'),
        library.button('Save a copy', () => library.run(() => library.openSave({ copy: true, record, fromEditor: false })), 'patch-manage')
    );
    if (record.source === 'cloud') {
        actions.append(library.button('Copy URL', () => library.run(() => library.share(record))));
        if (record.visibility === 'public') {
            const like = library.button(`Thumbs up · ${record.likeCount || 0}`, () => library.run(async () => {
                if (!library.user) return library.signIn({ action: 'like', id: record.id });
                like.disabled = true;
                try {
                    Object.assign(record, await library.cloud.like(record.id, !record.likedByMe));
                    like.textContent = `Thumbs up · ${record.likeCount}`;
                    like.setAttribute('aria-pressed', String(record.likedByMe));
                } finally { like.disabled = false; }
            }));
            like.setAttribute('aria-pressed', String(!!record.likedByMe));
            like.disabled = !!record.canEdit || !!record.awaitingPermissions || !!(library.displayingPublicPage && (library.cloudLoading || library.restoredSession || library.config.unavailable || library.user || library.listErrors.public));
            actions.append(like);
        }
        if (record.canEdit) {
            actions.append(library.button(record.visibility === 'public' ? 'Make private' : 'Make public', () => library.run(() => library.toggleVisibility(record)), 'patch-manage'));
        }
    }
    if (record.source === 'local') actions.append(library.button('Export JSON', () => library.exportRecord(record), 'patch-manage'));
    if (record.source === 'local' && library.user) actions.append(library.button('Save to account', () => library.run(() => library.openSave({ record, fromEditor: false, destination: 'cloud' })), 'patch-manage'));
    if (record.source === 'local' || record.canEdit) actions.append(library.button('Delete', () => library.run(() => library.remove(record)), 'patch-manage'));
    card.append(actions);
    return card;
}
