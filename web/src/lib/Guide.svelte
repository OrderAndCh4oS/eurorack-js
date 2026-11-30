<script>
    let { data } = $props();
    let sections = $derived([...new Set(data.sidebar.map(page => page.group))]);
</script>

<svelte:head>
    {@html data.head}
</svelte:head>

<main id="main-content" class="docs-page" class:docs-index={data.path === '/docs'}
    data-content-page data-page-title={data.title + ' · Eurorack'} tabindex="-1">
    <div class="docs-layout">
        <aside class="docs-sidebar">
            <details class="docs-menu" open>
                <summary>Contents</summary>
                <nav aria-label="Documentation">
                    <a class="docs-directory-link" href="/docs/modules">Module guides</a>
                    {#each sections as section}
                        <div class="docs-nav-group">
                            <p>{section}</p>
                            <ul>
                                {#each data.sidebar.filter(page => page.group === section) as page}
                                    <li><a href={page.path} aria-current={page.path === data.path ? 'page' : undefined}>{page.navTitle}</a></li>
                                {/each}
                            </ul>
                        </div>
                    {/each}
                </nav>
            </details>
        </aside>
        <article class="docs-article">
            <header class="docs-header">
                <p class="docs-eyebrow">
                    {#if data.module}<a href="/patches/modules">Module demos</a>{:else}Documentation{/if} / {data.group}
                </p>
                <h1>{data.title}</h1>
                <div class="docs-intro">{@html data.intro}</div>
            </header>
            <!-- Both Markdown fragments originate from allowlisted repository
                 files. Their renderer escapes inline markup and validates URLs. -->
            <div class="docs-prose">{@html data.html}</div>
            <nav class="docs-pagination" aria-label="More documentation">
                {#if data.previous}
                    <a rel="prev" href={data.previous.path}><span>← Previous</span><strong>{data.previous.title}</strong></a>
                {:else}<span></span>{/if}
                {#if data.next}
                    <a rel="next" href={data.next.path}><span>Next →</span><strong>{data.next.title}</strong></a>
                {:else}<span></span>{/if}
            </nav>
            <p class="docs-source"><a href={data.sourceUrl}>View Markdown on GitHub <span aria-hidden="true">↗</span></a></p>
        </article>
        <aside class="docs-toc">
            <details open>
                <summary>On this page</summary>
                <nav aria-label="On this page">
                    <ol>
                        {#each data.headings as heading}
                            <li class={'docs-toc-level-' + heading.depth}><a href={'#' + heading.id}>{heading.title}</a></li>
                        {/each}
                    </ol>
                </nav>
            </details>
        </aside>
    </div>
</main>
