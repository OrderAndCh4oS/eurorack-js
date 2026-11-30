<script>
    let { state, page, previous, next, status } = $props();
    const titles = { public: 'Public patches', mine: 'My patches' };
</script>

<header class="patch-library-header">
    <div>
        <h1>{titles[state.view]}</h1>
        {#if state.view === 'public'}
            <p class="patch-library-intro">Shared patches to play and copy.</p>
        {:else}
            <p class="patch-library-intro">Patches saved in your browser or your account.</p>
        {/if}
    </div>
    {#if state.view === 'public'}
        <div class="patch-library-controls">
            <form action="/patches" class="patch-library-search">
                <input type="search" name="q" aria-label="Search public patches" placeholder="Search public patches" value={state.query} maxlength="100" />
                {#if state.sort === 'popular'}<input type="hidden" name="sort" value="popular" />{/if}
                {#if state.period !== 'all'}<input type="hidden" name="period" value={state.period} />{/if}
                <button type="submit">Search</button>
            </form>
        </div>
    {/if}
</header>

{#if state.view === 'public'}
    <section class="patch-library-section">
        <h2>Shared racks</h2>
        {#if status === 400}
            <p class="patch-empty">This page link is no longer valid. <a href="/patches">Browse public patches</a></p>
        {:else if status !== 200}
            <p class="patch-empty">Public patches are temporarily unavailable. Please try again.</p>
        {:else if page.patches.length}
            <div class="patch-grid">
                {#each page.patches as patch}
                    <article class="patch-entry" data-patch-source="cloud" data-patch-id={patch.id} data-patch-revision={patch.revision}>
                        {#if patch.images?.thumbnail}
                            <a class="patch-preview-frame" href={'/patches/' + patch.id} aria-label={'Open ' + patch.name} tabindex="-1">
                                <img src={patch.images.thumbnail} data-dark-srcset={patch.images.dark?.thumbnail} alt={'Rack for ' + patch.name} loading="lazy" decoding="async" />
                            </a>
                        {/if}
                        <div class="patch-entry-caption">
                            <div class="patch-entry-meta"><span>Public</span><span>{patch.moduleCount} modules</span></div>
                            <h3><a href={'/patches/' + patch.id}>{patch.name}</a></h3>
                            {#if patch.authorName}<p>By {patch.authorName}</p>{/if}
                            {#if patch.description}<p>{patch.description}</p>{/if}
                        </div>
                    </article>
                {/each}
            </div>
        {:else}
            <p class="patch-empty">{state.query ? 'No matching patches.' : 'No public patches yet.'}</p>
        {/if}
        {#if previous || next}
            <nav class="patch-pagination" aria-label="Shared racks pages">
                {#if previous}<a class="patch-button" href={previous} rel="prev">Previous</a>{/if}
                {#if next}<a class="patch-button" href={next} rel="next">Next</a>{/if}
            </nav>
        {/if}
    </section>
{/if}
