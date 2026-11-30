<script>
    let { data } = $props();
</script>

<svelte:head>
    {@html data.head}
</svelte:head>

<main id="main-content" class="docs-page docs-index" data-content-page data-page-title="Module guides · Eurorack" tabindex="-1">
  <div class="docs-layout">
    <aside class="docs-sidebar">
        <details class="docs-menu" open>
            <summary>Module families</summary>
            <nav aria-label="Module families">
                <ul>
                    {#each data.families as family}
                        <li><a href={'#family-' + family.key}>{family.label}</a></li>
                    {/each}
                </ul>
            </nav>
        </details>
    </aside>
    <article class="docs-article">
        <header class="docs-header">
            <h1>Module guides</h1>
            <p>Choose a module to read its panel guide or <a href="/patches/modules">open the playable demo directory</a>.</p>
        </header>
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
                <input type="search" name="q" aria-label="Find a demo" maxlength="100" />
                <button type="submit">Search</button>
            </div>
        </form>
        <div class="docs-prose">
            {#each data.families as family}
                <section aria-labelledby={'family-' + family.key}>
                    <h2 id={'family-' + family.key}>{family.label}</h2>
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
    </article>
  </div>
</main>
