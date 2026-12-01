import { createHash } from 'node:crypto';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { transform } from 'esbuild';
import { readRackCss } from '../../server/rendering/rack-page.js';

export const STYLE_BUNDLES = {
    theme: {
        filePrefix: 'theme',
        files: ['industrial-theme']
    },
    app: {
        filePrefix: 'app',
        files: [
            'patch-library',
            'rack-debugger',
            'rack-analysis',
            'site',
            'docs',
            'marketing',
            'patch-workbench',
            'control-value-tooltip',
            'rack-player'
        ]
    },
    midiTools: {
        filePrefix: 'midi-tools',
        files: ['midi-tools', 'control-value-tooltip']
    },
    emailSignIn: {
        filePrefix: 'email-sign-in',
        files: ['site', 'email-sign-in']
    }
};

export async function minifyCss(source) {
    const result = await transform(source, { loader: 'css', minify: true });
    return result.code.trimEnd();
}

export async function buildStyles(root, out) {
    const srcDir = join(root, 'src/styles');
    const outDir = join(out, 'styles');
    const entries = (await readdir(srcDir)).filter(file => file.endsWith('.css')).sort();
    const sources = new Map();

    await Promise.all(entries.map(async file => {
        const name = file.slice(0, -4);
        const raw = await readFile(join(srcDir, file), 'utf8');
        sources.set(name, raw);
        await writeFile(join(outDir, file), await minifyCss(raw));
    }));

    const rackInline = await minifyCss(await readRackCss());
    // Write the combined minified rack.css for patch-preview-frame.js and remove
    // the raw source partials copied into dist/styles/rack/.
    await writeFile(join(outDir, 'rack.css'), rackInline);
    await rm(join(outDir, 'rack'), { recursive: true, force: true });

    const bundles = {};
    for (const [key, { filePrefix, files }] of Object.entries(STYLE_BUNDLES)) {
        const combined = files.map(name => {
            const css = sources.get(name);
            if (css === undefined) throw new Error(`Missing stylesheet for bundle "${key}": ${name}.css`);
            return css;
        }).join('\n');
        const minified = await minifyCss(combined);
        const hash = createHash('sha256').update(minified).digest('hex').slice(0, 16);
        const url = `/styles/${filePrefix}-${hash}.css`;
        await writeFile(join(out, url), minified);
        bundles[key] = url;
    }

    return { ...bundles, rackInline };
}

const styleLink = name => new RegExp(`[ \\t]*<link\\s+rel="stylesheet"\\s+href="/styles/${name}\\.css"\\s*/?>\\r?\\n?`, 'g');
const hasStyleLink = (html, name) => new RegExp(`<link\\s+rel="stylesheet"\\s+href="/styles/${name}\\.css"\\s*/?>`).test(html);

function replaceStyleLink(html, name, replacement) {
    return html.replace(
        new RegExp(`<link\\s+rel="stylesheet"\\s+href="/styles/${name}\\.css"\\s*/?>`),
        replacement
    );
}

export function rewriteStylesheetLinks(html, styles) {
    if (!styles) return html;
    let output = html;
    if (hasStyleLink(output, 'industrial-theme')) {
        output = replaceStyleLink(output, 'industrial-theme', `<link rel="stylesheet" href="${styles.theme}">`);
    }

    if (hasStyleLink(output, 'rack-player')) {
        for (const name of ['patch-workbench', 'control-value-tooltip', 'patch-library', 'rack-debugger', 'rack-analysis', 'site', 'docs', 'marketing']) {
            output = output.replace(styleLink(name), '');
        }
        output = replaceStyleLink(output, 'rack-player', `<link rel="stylesheet" href="${styles.app}">`);
    } else if (hasStyleLink(output, 'patch-library')) {
        for (const name of ['site', 'docs', 'marketing']) {
            output = output.replace(styleLink(name), '');
        }
        output = replaceStyleLink(output, 'patch-library', `<link rel="stylesheet" href="${styles.app}">`);
    } else if (hasStyleLink(output, 'midi-tools')) {
        output = output.replace(styleLink('control-value-tooltip'), '');
        output = replaceStyleLink(
            output,
            'midi-tools',
            `<link rel="stylesheet" href="${styles.midiTools}">\n    <link rel="prefetch" as="style" href="${styles.app}">`
        );
    } else if (hasStyleLink(output, 'email-sign-in')) {
        output = output.replace(styleLink('site'), '');
        output = replaceStyleLink(
            output,
            'email-sign-in',
            `<link rel="stylesheet" href="${styles.emailSignIn}">\n    <link rel="prefetch" as="style" href="${styles.app}">`
        );
    }

    const leftover = output.match(/href="\/styles\/(?!theme-|app-|midi-tools-|email-sign-in-)[^"]+\.css"/);
    if (leftover) {
        throw new Error(`Unhashed stylesheet reference remained after bundling: ${leftover[0]}`);
    }
    return output;
}
