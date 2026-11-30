import { loadDocument, manifest } from '#lib/server/documentation.js';

export const entries = () => manifest.families.flatMap(group => group.guides.map(guide => ({ id: guide.id })));
export const load = ({ params }) => loadDocument('/docs/modules/' + params.id);
