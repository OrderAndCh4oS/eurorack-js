// The playable rack takes ownership of these same surfaces once its audio UI is ready.
import { withRackHead } from '../../../../server/rendering/rack-page.js';
import { playerMediaQuery } from '../../../../src/js/ui/rack-player.js';
import { publicCatalogueResponse } from '../../../../server/services/catalogue-cache.js';

export function rackHtml(shell, { head, body, origin, view, patchId }) {
    const surface = /(<section id="patchLibrary"[^>]*?) hidden><\/section>/;
    shell = withRackHead(shell, head).replace('</head>', () =>
        `<meta name="application-origin" content="${new URL(origin).origin}"></head>`)
        .replace(/<body[^>]*>/, start => `${start}<script>if (matchMedia(${JSON.stringify(playerMediaQuery)}).matches) document.body.classList.add('rack-player');</script>`);
    if (patchId) {
        // Start on the rack even if downloading the instrument takes several seconds.
        // Readers without scripting get the same public summary in the initial HTML.
        return shell.replace(surface, (_, section) => `${section} data-server-patch="${patchId}" hidden>${body}</section>`)
            .replace('</head>', '<noscript><style>#patchLibrary[data-server-patch] { display: block !important; } #rackView, #toolbar { display: none !important; }</style></noscript></head>')
            .replace('<button id="startButton">▶ Start</button>', '<button id="startButton" disabled>Play</button>')
            .replace('<div id="rackStage">', '<p id="savedPatchLoadStatus" role="status" hidden></p><div id="rackStage">');
    }
    if (view) shell = shell.replace('data-patch-view="rack" aria-current="page"', 'data-patch-view="rack"')
        .replace(`data-patch-view="${view}"`, `data-patch-view="${view}" aria-current="page"`);
    return shell
        .replace(/<body class="/, '<body class="patch-library-open ')
        .replace(surface, (_, section) => `${section} data-server-catalogue="${view}">${body}</section>`)
        .replace('id="rackView">', 'id="rackView" hidden>');
}

export function rackResponse(shell, route, catalogue) {
    let html = rackHtml(shell, route);
    if (catalogue && route.view === 'public' && route.status === 200) {
        const json = JSON.stringify(catalogue.page).replaceAll('<', '\\u003c');
        html = html.replace(/<script\b[^>]*\bid="patchPreload"/, match =>
            `<script type="application/json" id="publicCatalogueData">${json}</script>\n${match}`);
        return publicCatalogueResponse(catalogue.request, html, catalogue.page, patchHeaders());
    }
    return patchResponse(html, route.status);
}

export function patchResponse(html, status = 200, details = false) {
    return new Response(html, { status, headers: patchHeaders(details) });
}

function patchHeaders(details) {
    return {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store, max-age=0',
        'Vercel-CDN-Cache-Control': 'no-store',
        'CDN-Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy': details
            ? "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
            : "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    };
}

// Construct an anonymous request even when the visiting browser has an owner's session.
export function publicRead(locals, path, signal) {
    return locals.patchApi(new Request(new URL(path, locals.siteOrigin), { signal }));
}
