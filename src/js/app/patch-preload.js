import { CloudClient } from '../patches/cloud-client.js';
import { setupPatchCardPreload } from '../patches/patch-card-preload.js';
import { getPublicCatalogue } from '../patches/public-catalogue.js';
import { getStaticPages } from '../patches/static-pages.js';

// A direct link and its eventual editor share one credentialed read. On the
// catalogue the same client owns the reads started by the visible patch cards.
let cloud;
export function getRackCloud() {
    return cloud ??= new CloudClient();
}

if (typeof document !== 'undefined' && document.getElementById('patchPreload')) {
    const client = getRackCloud();
    client.preloadPatch(window.location);
    const watchCards = () => {
        const surface = document.getElementById('patchLibrary');
        if (surface) setupPatchCardPreload(surface, client);
    };
    if (document.getElementById('patchLibrary')) watchCards();
    else document.addEventListener('DOMContentLoaded', watchCards, { once: true });
}

if (typeof document !== 'undefined' && document.querySelector('#cataloguePreload, #patchPreload')) {
    getPublicCatalogue(document).preload();
    void getStaticPages(document).preload();
}
