import { error } from '@sveltejs/kit';
import manifest from '../../../.generated/docs/manifest.json';

// Only the current allowlist is routable, even when a local incremental build
// still has a JSON file for a renamed or removed guide.
const documents = new Map([
    ...manifest.pages.map(({ path }) => [path, path.split('/').pop()]),
    ...manifest.families.flatMap(family => family.guides.map(guide => [guide.path, 'guides/' + guide.id]))
]);
const prefix = '../../../.generated/docs/';
const files = import.meta.glob(['../../../.generated/docs/**/*.json', '!../../../.generated/docs/manifest.json'], { import: 'default' });

export { manifest };

export const moduleDirectory = { path: '/docs/modules', navTitle: 'Module guides', group: 'Using Eurorack' };

export async function loadDocument(path) {
    const filename = documents.get(path);
    if (!filename) error(404, 'Documentation page not found');
    return files[prefix + filename + '.json']();
}
