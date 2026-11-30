// The playable rack takes ownership of these same surfaces once its audio UI is ready.
import { withRackHead } from '../../../../server/rack-page.js';

export function rackHtml(shell, { head, body, origin, view, patchId }) {
    const marker = patchId ? `data-server-patch="${patchId}"` : `data-server-catalogue="${view}"`;
    if (view) shell = shell.replace('data-patch-view="rack" aria-current="page"', 'data-patch-view="rack"')
        .replace(`data-patch-view="${view}"`, `data-patch-view="${view}" aria-current="page"`);
    return withRackHead(shell, head)
        .replace('</head>', () => `<meta name="application-origin" content="${new URL(origin).origin}"></head>`)
        .replace(/<body class="/, '<body class="patch-library-open ')
        .replace(/(<section id="patchLibrary"[^>]*?) hidden><\/section>/,
            (_, section) => `${section} ${marker}>${body}</section>`)
        .replace('id="rackView">', 'id="rackView" hidden>');
}

export function rackResponse(shell, route) {
    return patchResponse(rackHtml(shell, route), route.status);
}

export function patchResponse(html, status = 200, details = false) {
    return new Response(html, {
        status,
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, no-store, max-age=0',
            'Vercel-CDN-Cache-Control': 'no-store',
            'CDN-Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'same-origin',
            'Content-Security-Policy': details
                ? "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
                : "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
        }
    });
}

// Construct an anonymous request even when the visiting browser has an owner's session.
export function publicRead(locals, path, signal) {
    return locals.patchApi(new Request(new URL(path, locals.siteOrigin), { signal }));
}
