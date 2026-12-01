import { patchHead } from '../../src/js/patches/page-metadata.js';
import { rackModulePreloadTag, rackPageScripts, rackStyleUrls } from './rack-assets.js';
export { patchHead };

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function patchHtml(patch, baseUrl, patchId, status, rackAssets) {
    const publicPatch = patch?.visibility === 'public' ? patch : null;
    const canonical = `${baseUrl}/patches/${patchId}`;
    const copiedFrom = publicPatch?.provenance?.parentCreatorName && patch.provenance.parentCreatorName !== patch.provenance.originalCreatorName ? ` · Copied from ${escape(patch.provenance.parentCreatorName)}` : '';
    const attribution = publicPatch?.provenance?.parentId ? `<p>Original by ${escape(patch.provenance.originalCreatorName)}${copiedFrom}${patch.provenance.parentAvailable ? ` · <a href="/patches/${escape(patch.provenance.parentId)}">Source patch</a>` : ''}</p>` : '';
    const unavailable = status === 503 ? 'Saved patches are temporarily unavailable. Please try again.' : 'Patch unavailable. Sign in if it belongs to you.';
    const styles = rackStyleUrls(rackAssets);
    const scripts = rackPageScripts(rackAssets);
    const themeCss = styles ? styles.theme : '/styles/industrial-theme.css';
    const pageCss = styles
        ? `<link rel="stylesheet" href="${styles.app}">`
        : '<link rel="stylesheet" href="/styles/patch-library.css"><link rel="stylesheet" href="/styles/site.css">';
    const themeScript = scripts ? scripts.themeMode : '/js/app/theme-mode.js';
    const detailScript = scripts ? scripts.patchDetail : '/js/patches/patch-detail.js';
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${patchHead(patch, baseUrl, patchId)}
${rackModulePreloadTag(rackAssets)}
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any">
<link rel="stylesheet" href="${themeCss}">
<script type="module" blocking="render" src="${themeScript}"></script>
<style>:root{--paper:var(--factory-paper);--ink:var(--factory-ink);--accent:var(--factory-orange)}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace}header,main,footer{padding:20px;max-width:1280px;margin:auto}header{display:flex;align-items:center;flex-wrap:wrap;gap:12px;justify-content:space-between;border-bottom:2px solid var(--ink)}a{color:inherit;text-underline-offset:3px}h1{font-size:clamp(24px,4vw,48px);line-height:1.1;font-weight:600}p{max-width:80ch;white-space:pre-line}.rack-preview{width:100%;max-height:65vh;object-fit:contain;border:2px solid var(--ink);background:#151612}.patch-actions{display:flex;flex-wrap:wrap;gap:8px;margin:24px 0}.patch-actions a,button{font:inherit;border:1px solid var(--ink);padding:10px 14px;color:var(--ink);background:var(--paper);cursor:pointer;text-decoration:none}.patch-actions a:first-child,.patch-actions button[aria-pressed="true"]{background:var(--accent);color:var(--factory-action-ink)}button:disabled{opacity:.6;cursor:wait}button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}footer{border-top:1px solid var(--ink);font-size:12px}#patch-status{min-height:1.5em}</style>
${pageCss}<script type="module" src="${detailScript}"></script></head>
<body data-patch-id="${escape(patchId)}"><header><a href="/">EURORACK</a><a href="/patches">PUBLIC PATCHES</a><button type="button" data-theme-mode-toggle aria-pressed="false" hidden>Dark mode</button></header>
<main id="patch-detail"><p>SAVED PATCH</p><h1>${publicPatch ? escape(patch.name) : 'Saved patch'}</h1>
${publicPatch ? `<p>By ${escape(patch.authorName)}</p>${attribution}<p>${escape(patch.description)}</p>${patch.images ? `<img class="rack-preview" src="${escape(patch.images.full)}"${patch.images.dark ? ` data-dark-srcset="${escape(patch.images.dark.full)}"` : ''} alt="Rack for ${escape(patch.name)}">` : ''}` : `<p>${unavailable}</p>`}
<div class="patch-actions"><a href="/patches/${escape(patchId)}">Open in rack</a><button type="button" data-action="sign-in">Sign in</button>${publicPatch ? `<button type="button" data-action="like" aria-pressed="false">Thumbs up · ${escape(patch.likeCount)}</button><button type="button" data-action="copy">Save a copy</button><button type="button" data-action="share">Copy URL</button><a href="https://twitter.com/intent/tweet?url=${encodeURIComponent(canonical)}&amp;text=${encodeURIComponent(patch.name)}" target="_blank" rel="noopener noreferrer">Share on X</a><a href="https://bsky.app/intent/compose?text=${encodeURIComponent(`${patch.name} ${canonical}`)}" target="_blank" rel="noopener noreferrer">Share on Bluesky</a>` : ''}</div>
<p id="patch-status" role="status" aria-live="polite"></p></main><footer><nav aria-label="Legal"><a href="/privacy-policy" target="_blank" rel="noopener noreferrer">Privacy</a> · <a href="/terms-of-service" target="_blank" rel="noopener noreferrer">Terms</a></nav></footer></body></html>`;
}
