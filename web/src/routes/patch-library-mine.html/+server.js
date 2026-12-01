import { render } from 'svelte/server';
import shell from '../../../.generated/rack-shell.html?raw';
import { siteOrigin } from '../../../../server/rendering/sitemaps.js';
import { catalogueHead } from '../../../../src/js/patches/page-metadata.js';
import { rackHtml } from '../../lib/server/patches.js';
import Catalogue from '../patches/Catalogue.svelte';

export const prerender = true;

export function GET() {
    const state = { view: 'mine' };
    const { body } = render(Catalogue, { props: { state } });
    return new Response(rackHtml(shell, { head: catalogueHead(state, siteOrigin), body, origin: siteOrigin, view: state.view }), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
}
