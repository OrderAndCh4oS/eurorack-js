<script>
    let { state, page, previous, next, status } = $props();
    const titles = { public: 'Public patches', mine: 'My patches' };
    const plural = (count, singular, many = `${singular}s`) => `${count} ${count === 1 ? singular : many}`;
</script>

<header class="patch-library-header">
    <div>
        <h1>{titles[state.view]}</h1>
        {#if state.view === 'public'}
            <p class="patch-library-intro">Shared patches to play and copy.</p>
        {:else}
            <p class="patch-library-intro">Saved in this browser or your account.</p>
        {/if}
    </div>
    <form action="/patches" class="patch-library-controls" role="search" aria-label={'Search ' + titles[state.view].toLowerCase()}>
        {#if state.view === 'mine'}<input type="hidden" name="view" value="mine" />{/if}
        <div class="patch-library-search">
            <input type="search" name="q" aria-label={'Search ' + titles[state.view].toLowerCase()} placeholder={'Search ' + titles[state.view].toLowerCase()} value={state.query} maxlength="100" />
            <button type="submit">Search</button>
        </div>
        {#if state.view === 'public'}
            <div class="patch-library-filters">
                <label>Sort by<select name="sort" value={state.sort}><option value="newest">Newest</option><option value="popular">Most popular</option></select></label>
                {#if state.sort === 'popular'}
                    <label>Time period<select name="period" value={state.period}>
                        <option value="all">All time</option><option value="day">Past day</option><option value="week">Past week</option><option value="month">Past month</option><option value="year">Past year</option>
                    </select></label>
                {/if}
            </div>
        {/if}
    </form>
</header>

{#if state.view === 'mine'}
    <noscript>
        <section class="patch-library-section">
            <p class="patch-empty">Enable JavaScript to view patches saved in this browser or your account. <a href="/patches">Browse public patches</a></p>
        </section>
    </noscript>
{:else if state.view === 'public'}
    <section class="patch-library-section">
        <h2>Shared racks{page.patches.length ? ' · ' + page.patches.length : ''}</h2>
        {#if status === 400}
            <p class="patch-empty" role="alert">This page link is no longer valid. <a href="/patches">Browse public patches</a></p>
        {:else if status !== 200}
            <p class="patch-empty" role="alert">Public patches are temporarily unavailable. Please try again.</p>
        {:else if page.patches.length}
            <div class="patch-grid">
                {#each page.patches as patch}
                    <article class="patch-entry" data-patch-source="cloud" data-patch-id={patch.id} data-patch-revision={patch.revision} data-patch-visibility="public">
                        <a class="patch-preview-frame" href={'/patches/' + patch.id} aria-hidden="true" tabindex="-1">
                            {#if patch.images?.thumbnail}
                                <img src={patch.images.thumbnail} data-dark-srcset={patch.images.dark?.thumbnail} alt="" loading="lazy" decoding="async" />
                            {:else}
                                <span class="patch-preview-placeholder">Rack preview</span>
                            {/if}
                        </a>
                        <div class="patch-entry-caption">
                            <div class="patch-entry-meta"><span>Public</span><span>{plural(patch.moduleCount, 'module')}</span></div>
                            <h3><a href={'/patches/' + patch.id}>{patch.name}</a></h3>
                            {#if patch.authorName}<p>By {patch.authorName}</p>{/if}
                            {#if patch.description}<p>{patch.description}</p>{/if}
                            {#if state.sort === 'popular' && state.period !== 'all' && Number.isInteger(patch.popularityCount)}
                                <p class="patch-popularity">{plural(patch.popularityCount, 'thumbs-up')} in the past {state.period}.</p>
                            {/if}
                            {#if patch.provenance?.parentId}
                                <p>Original by {patch.provenance.originalCreatorName}</p>
                                {#if patch.provenance.parentAvailable}<a href={'/patches/' + patch.provenance.parentId}>Source patch</a>{/if}
                            {/if}
                        </div>
                        <div class="patch-entry-actions">
                            <a class="patch-button primary" href={'/patches/' + patch.id}>Open in rack</a>
                            <a class="patch-button patch-native-details" href={'/patches/' + patch.id + '?view=details'}>Patch details</a>
                            <span class="patch-public-score">Thumbs up · {patch.likeCount || 0}</span>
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
