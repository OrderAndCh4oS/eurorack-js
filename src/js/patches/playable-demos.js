import { MODULE_DEMOS } from '../config/module-demos.js';
import { TEST_PATCHES } from '../config/test-patches.js';
import introduction from '../config/patches/demo-introduction.js';
import { staticPageHead } from './static-page-head.js';

export const isIntroductionDemoLocation = location => location.pathname === '/' && !location.hash && new URLSearchParams(location.search).get('demo') === 'introduction';
export function testPatchAt(location) {
    if (location.pathname !== '/' || location.hash) return null;
    const name = new URLSearchParams(location.search).get('test');
    return Object.hasOwn(TEST_PATCHES, name) ? TEST_PATCHES[name] : null;
}
export function playablePatchAt(location) {
    return isIntroductionDemoLocation(location) ? introduction : testPatchAt(location);
}
export function playablePage(patch) {
    const intro = patch === introduction;
    const path = '/?' + new URLSearchParams(intro ? { demo: 'introduction' } : { test: patch.name });
    const title = patch.name.replace(/^Test - /, '');
    const guides = MODULE_DEMOS.filter(guide => guide.patch === patch.name);
    const count = patch.state.modules.length;
    const description = patch.description || (guides.length === 1 ? guides[0].intro : '') ||
        `Play the ${title} patch in EurorackJS and explore its ${count} connected ${count === 1 ? 'module' : 'modules'}.`;
    return { title, description, path };
}

export function playableHead(patch, file, origin) {
    const page = playablePage(patch);
    return staticPageHead({ ...page, title: patch.name }, {
        file, alt: page.title + ' playable EurorackJS rack.',
        mimeType: 'image/png', width: 1200, height: 630
    }, origin);
}
