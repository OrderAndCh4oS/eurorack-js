import { manifest } from '#lib/server/documentation.js';

export const load = () => ({
    head: manifest.directoryHead,
    path: '/docs/modules',
    title: 'Module guides',
    group: 'Using Eurorack',
    families: manifest.families,
    headings: manifest.families.map(({ key, label }) => ({ id: 'family-' + key, title: label, depth: 2 }))
});
