import { manifest, moduleDirectory } from '#lib/server/documentation.js';

export const prerender = true;
export const csr = false;

export function load() {
    const [startHere, ...articles] = manifest.pages;
    return { navigation: manifest.navigation, sidebar: [startHere, moduleDirectory, ...articles] };
}
