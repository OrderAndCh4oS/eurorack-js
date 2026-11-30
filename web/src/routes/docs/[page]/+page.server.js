import { loadDocument, manifest } from '#lib/server/documentation.js';

export const entries = () => manifest.pages.filter(({ path }) => path !== '/docs').map(({ path }) => ({ page: path.split('/').pop() }));
export const load = ({ params }) => loadDocument('/docs/' + params.page);
