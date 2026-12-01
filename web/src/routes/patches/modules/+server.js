import { render } from 'svelte/server';
import shell from '../../../../.generated/rack-shell.html?raw';
import demos from '../../../../.generated/demo-catalogue.json';
import { catalogueHead } from '../../../../../src/js/patches/page-metadata.js';
import { siteOrigin } from '../../../../../server/rendering/sitemaps.js';
import { rackHtml } from '../../../lib/server/patches.js';
import DemoCatalogue from '../DemoCatalogue.svelte';

export const prerender = true;

export function GET() {
    const state = { view: 'tests', query: '' };
    const { body } = render(DemoCatalogue, { props: { state, page: { patches: demos } } });
    return new Response(rackHtml(shell, { head: catalogueHead(state, siteOrigin), body, origin: siteOrigin, view: state.view }), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
}
