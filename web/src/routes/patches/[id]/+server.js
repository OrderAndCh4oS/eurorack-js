import { render } from 'svelte/server';
import { patchHtml } from '../../../../../server/rendering/html.js';
import { rackModulePreloadTag, rackStyleUrls } from '../../../../../server/rendering/rack-assets.js';
import { patchHead } from '../../../../../src/js/patches/page-metadata.js';
import { publicRead, patchResponse, rackResponse } from '../../../lib/server/patches.js';
import PatchSummary from './PatchSummary.svelte';

export async function GET({ url, params, request, locals }) {
    if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(params.id)) {
        const styles = rackStyleUrls(locals.rackAssets);
        const themeCss = styles ? styles.theme : '/styles/industrial-theme.css';
        const pageCss = styles ? styles.app : '/styles/patch-library.css';
        return patchResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
            <title>Patch not found · Eurorack</title>${rackModulePreloadTag(locals.rackAssets)}<link rel="stylesheet" href="${themeCss}">
            <link rel="stylesheet" href="${pageCss}"></head><body class="theme-industrial theme-light skin-factory">
            <main class="patch-library"><header class="patch-library-header"><div><h1>Patch not found</h1>
            <p class="patch-library-intro">This link does not identify a saved rack.</p>
            <p><a href="/patches">Browse public patches</a></p></div></header></main></body></html>`, 404, true);
    }
    let record = null;
    let status = 503;
    try {
        const response = await publicRead(locals, '/api/patches/' + params.id + '?view=summary', request.signal);
        if (response.ok) {
            record = await response.json();
            status = record?.visibility === 'public' ? 200 : 404;
        } else {
            status = response.status === 404 ? 404 : 503;
            if (status >= 500) console.error('Patch SSR upstream failed', { status: response.status });
        }
    } catch (error) {
        console.error('Patch SSR read failed', { name: error?.name || 'Error' });
        status = 503;
    }
    const patch = record?.visibility === 'public' ? record : null;
    if (url.searchParams.get('view') === 'details') {
        return patchResponse(patchHtml(patch, locals.siteOrigin, params.id, status, locals.rackAssets), status, true);
    }
    const { body } = render(PatchSummary, { props: { patch, status } });
    return rackResponse(await locals.rackShell(), {
        head: patchHead(patch, locals.siteOrigin, params.id), body, origin: locals.siteOrigin,
        patchId: params.id, status
    });
}
