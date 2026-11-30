import { manifest } from '#lib/server/documentation.js';

export const prerender = true;
export const csr = false;

export function load() {
    return { navigation: manifest.navigation, sidebar: manifest.pages };
}
