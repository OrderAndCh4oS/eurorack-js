import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TEST_PATCHES } from '../src/js/config/test-patches.js';
import { TEST_PATCH_PREVIEWS } from '../src/js/config/test-patch-previews.js';
import introduction from '../src/js/config/patches/demo-introduction.js';
import { playableHead, playablePage } from '../src/js/site/playable-demos.js';
import { withRackHead } from '../server/rendering/rack-page.js';
import { writeModuleSocialCard } from './lib/module-guides.mjs';

const patches = [introduction, ...Object.values(TEST_PATCHES)];
export function playableFile(patch) {
    const slug = playablePage(patch).title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return '/playable-demos/' + slug + '.html';
}

export async function writePlayableCards(root, out) {
    const introPreview = JSON.parse(await readFile(join(root, 'src/patch-previews/introduction/manifest.json'), 'utf8'));
    const cards = {};
    for (const patch of patches) {
        const preview = patch === introduction
            ? { light: { file: 'introduction/' + introPreview.variants[0].file } }
            : TEST_PATCH_PREVIEWS[patch.name];
        const card = await writeModuleSocialCard({
            title: playablePage(patch).title, caption: patch === introduction ? 'Playable patch' : 'Playable module demo', preview
        }, root, out);
        cards[patch.name] = card.file;
    }
    return cards;
}

export async function writePlayablePages(out, rackHtml, cards) {
    await mkdir(join(out, 'playable-demos'), { recursive: true });
    for (const patch of patches) {
        const head = playableHead(patch, cards[patch.name], 'https://eurorackjs.orderandchaos.xyz');
        await writeFile(join(out, playableFile(patch)), withRackHead(rackHtml, head));
    }
}

// Exact static destinations keep unknown names on the ordinary rack. The
// introduction wins if a shared URL contains both selectors, as in the editor.
export function playableRewrites() {
    return patches.map(patch => {
        const [key, value] = [...new URLSearchParams(playablePage(patch).path.slice(2))][0];
        return { source: '/', has: [{ type: 'query', key, value: { eq: value } }], destination: playableFile(patch) };
    });
}

// Keep the normal Vercel JSON configuration consumable before the build. After
// adding a public demo, refresh only its generated root routes with this CLI.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes('--write-routes')) {
    const path = new URL('../vercel.json', import.meta.url);
    const config = await readFile(path, 'utf8');
    const rows = playableRewrites().map(rule => '    ' + JSON.stringify(rule) + ',').join('\n');
    const cleaned = config.replace(/^    \{"source":"\/","has":.*,"destination":"\/playable-demos\/[^"]+"\},\n/gm, '');
    await writeFile(path, cleaned.replace('  "rewrites": [\n', '  "rewrites": [\n' + rows + '\n'));
}
