<script>
    import Guide from '#lib/Guide.svelte';
    import ReadingLayout from '#lib/ReadingLayout.svelte';
    let { data } = $props();
</script>

<svelte:head>
    <title>{data.title} · Eurorack JS</title>
    <meta name="description" content={data.description} />
    <link rel="canonical" href={data.canonical} />
</svelte:head>

<ReadingLayout navigation={data.navigation} contact>
    <Guide {data}>
        {#snippet eyebrow()}{data.eyebrow}{/snippet}
        {#snippet introduction()}
            {@html data.intro}
            <p class="docs-source">Last updated · {data.updated}</p>
        {/snippet}
        <div class="docs-prose">{@html data.html}</div>
    </Guide>
</ReadingLayout>
