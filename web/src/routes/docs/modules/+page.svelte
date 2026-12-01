<script>
    import Guide from '#lib/Guide.svelte';
    let { data } = $props();
</script>

<Guide {data}>
    {#snippet introduction()}
        <p>Choose a module to read its panel guide or <a href="/patches/modules">open the playable demo directory</a>.</p>
    {/snippet}

    <form action="/patches" method="get" class="patch-library-controls" role="search" aria-label="Search playable demos">
        <input type="hidden" name="view" value="tests" />
        <div class="patch-library-filters">
            <label>Module family
                <select name="category">
                    <option value="">All families</option>
                    {#each data.families as family}
                        <option value={family.key}>{family.label}</option>
                    {/each}
                </select>
            </label>
        </div>
        <div class="patch-library-search">
            <input type="search" name="q" aria-label="Find a demo" placeholder="Search module demos" maxlength="100" />
            <button type="submit">Search</button>
        </div>
    </form>
    <div class="docs-prose">
        {#each data.families as family}
            {@const sectionId = 'family-' + family.key}
            <section aria-labelledby={sectionId}>
                <h2 id={sectionId}>{family.label}<a class="docs-heading-link" href={'#' + sectionId} aria-label={'Link to ' + family.label}>#</a></h2>
                <ul>
                    {#each family.guides as guide}
                        <li data-module-guide={guide.id}>
                            <a href={guide.path}>{guide.title}</a> — {guide.description}
                        </li>
                    {/each}
                </ul>
            </section>
        {/each}
    </div>
</Guide>
