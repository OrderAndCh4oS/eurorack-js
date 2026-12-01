<script module>
    import { CATEGORY_LABELS, CATEGORY_ORDER } from '../../../../src/js/rack/module-categories.js';
    import demos from '../../../.generated/demo-catalogue.json';
    const families = CATEGORY_ORDER.filter(category => demos.some(demo => demo.guide && demo.category === category));
</script>

<script>
    let { state, page, previous, next, status = 200 } = $props();
    const playable = name => '/?' + new URLSearchParams({ test: name }).toString();
    const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;
</script>

<header class="patch-library-header">
    <div>
        <h1>Module demos</h1>
        <p class="patch-library-intro">Explore the <a href="/docs/modules">built-in modules</a> with a listening guide, a panel reference and a patch you can play.</p>
    </div>
    <form action="/patches" class="patch-library-controls" role="search" aria-label="Search module demos">
        <input type="hidden" name="view" value="tests" />
        <div class="patch-library-search">
            <input type="search" name="q" aria-label="Search module demos" placeholder="Search module demos" value={state.query} maxlength="100" />
            <button type="submit">Search</button>
        </div>
        <div class="patch-library-filters">
            <label>Module family<select name="category" value={state.category || ''}>
                <option value="">All families</option>
                {#each families as family}<option value={family}>{CATEGORY_LABELS[family]}</option>{/each}
            </select></label>
        </div>
    </form>
</header>

<section class="patch-library-section">
    <h2>Guides and demo patches</h2>
    {#if status === 400}
        <p class="patch-empty" role="alert">This page link is no longer valid. <a href="/patches/modules">Browse module demos</a></p>
    {:else if page.patches.length}
        <div class="patch-grid">
            {#each page.patches as demo}
                <article class="patch-entry" data-module-guide={demo.guide?.id} data-patch-name={demo.name}>
                    {#if demo.thumbnail}
                        <a class="patch-preview-frame" href={playable(demo.name)} aria-hidden="true" tabindex="-1">
                            <img src={'/patch-previews/' + demo.thumbnail} data-dark-srcset={demo.darkThumbnail && '/patch-previews/' + demo.darkThumbnail} alt="" loading="lazy" decoding="async" />
                        </a>
                    {/if}
                    <div class="patch-entry-caption">
                        <div class="patch-entry-meta"><span>{CATEGORY_LABELS[demo.category] ?? 'Module demo'}</span><span>{plural(demo.moduleCount, 'module')}</span></div>
                        <h3><a href={demo.guide ? '/docs/modules/' + demo.guide.id : playable(demo.name)}>{demo.guide?.title ?? demo.name}</a></h3>
                        {#if demo.guide?.intro || demo.description}<p>{demo.guide?.intro ?? demo.description}</p>{/if}
                    </div>
                    <div class="patch-entry-actions">
                        <a class="patch-button" href={playable(demo.name)}>Open in rack</a>
                    </div>
                </article>
            {/each}
        </div>
    {:else}
        <p class="patch-empty">No matching demos. <a href="/patches/modules">Browse all module demos</a></p>
    {/if}
    {#if previous || next}
        <nav class="patch-pagination" aria-label="Guides and demo patches pages">
            {#if previous}<a class="patch-button" href={previous} rel="prev">Previous</a>{/if}
            {#if next}<a class="patch-button" href={next} rel="next">Next</a>{/if}
        </nav>
    {/if}
</section>
