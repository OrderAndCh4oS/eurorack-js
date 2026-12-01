import { manifest, moduleDirectory } from '#lib/server/documentation.js';

export const load = () => ({
    head: manifest.directoryHead,
    path: moduleDirectory.path,
    title: moduleDirectory.navTitle,
    group: moduleDirectory.group,
    families: manifest.families,
    headings: manifest.families.map(({ key, label }) => ({ id: 'family-' + key, title: label, depth: 2 }))
});
