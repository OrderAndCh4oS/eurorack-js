import { render } from 'svelte/server';
import { catalogueUrl, parseCatalogueLocation, paginateLocalPatches } from '../../../../src/js/patches/catalogue-state.js';
import { catalogueHead } from '../../../../src/js/patches/page-metadata.js';
import { publicRead, rackResponse } from '../../lib/server/patches.js';
import Catalogue from './Catalogue.svelte';
import DemoCatalogue from './DemoCatalogue.svelte';
import demos from '../../../.generated/demo-catalogue.json';

export async function GET({ url, request, locals }) {
    const state = parseCatalogueLocation(url);
    let status = 200;
    let page = { patches: [] };
    if (state.view === 'public') {
        const query = new URLSearchParams({ sort: state.sort, period: state.period });
        if (state.query) query.set('q', state.query);
        if (state.cursor) query.set('cursor', state.cursor);
        try {
            const response = await publicRead(locals, '/api/public-patches?' + query, request.signal);
            if (response.ok) page = await response.json();
            else {
                status = response.status === 400 ? 400 : 503;
                if (status >= 500) console.error('Public catalogue SSR upstream failed', { status: response.status });
            }
        } catch (error) {
            console.error('Public catalogue SSR read failed', { name: error?.name || 'Error' });
            status = 503;
        }
    } else if (state.view === 'tests') {
        if (!state.query && !state.cursor && !state.category) {
            return new Response(null, { status: 308, headers: { Location: '/patches/modules' } });
        }
        const records = state.category ? demos.filter(demo => demo.category === state.category) : demos;
        try { page = paginateLocalPatches(records, { kind: 'tests', query: state.query, category: state.category, cursor: state.cursor }); }
        catch (error) {
            if (error.code !== 'invalid_cursor') throw error;
            status = 400;
        }
    }
    const pageUrl = cursor => {
        if (!cursor) return null;
        const page = new URL(catalogueUrl({ ...state, cursor }, url.origin));
        return page.pathname + page.search;
    };
    const { body } = render(state.view === 'tests' ? DemoCatalogue : Catalogue, { props: {
        state, page, status, previous: pageUrl(page.previousCursor), next: pageUrl(page.nextCursor)
    } });
    return rackResponse(await locals.rackShell(), {
        head: catalogueHead(state, locals.siteOrigin), body, origin: locals.siteOrigin, view: state.view, status
    }, state.view === 'public' && status === 200 ? { request, page } : undefined);
}
