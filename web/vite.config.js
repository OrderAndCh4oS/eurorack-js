import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { siteOrigin, urlSet } from '../server/rendering/sitemaps.js';

const cdn = resolve(import.meta.dirname, '../dist');
const runtime = resolve(import.meta.dirname, '.generated/server');

export default defineConfig({
    plugins: [sveltekit({
        adapter: {
            name: 'eurorack-vercel',
            async adapt(builder) {
                // The existing Vercel Web Handler shares its database pool and
                // authorization rules with Kit. Only public HTML belongs in dist.
                builder.writePrerendered(cdn);
                builder.writeClient(cdn);
                builder.writeServer(runtime);
                builder.generateServerInstance(resolve(runtime, 'app.js'), { serverDirectory: runtime });
                const paths = ['/', '/introduction', '/patches', '/privacy-policy', '/terms-of-service',
                    ...builder.prerendered.pages.keys(), ...builder.prerendered.assets.keys()
                ].filter(path => path === '/' || !path.split('/').at(-1).includes('.'));
                await writeFile(resolve(cdn, 'sitemap.xml'), urlSet(siteOrigin, paths));
            }
        },
        prerender: { crawl: false }
    })]
});
