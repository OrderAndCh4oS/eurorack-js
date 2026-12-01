<script>
    let { patch, status } = $props();
</script>

<header class="patch-library-header">
    <div>
        <h1>{patch?.name ?? 'Saved patch'}</h1>
        {#if patch}
            <p>By {patch.authorName}</p>
            {#if patch.provenance?.parentId}
                <p>Original by {patch.provenance.originalCreatorName}{#if patch.provenance.parentAvailable} · <a href={'/patches/' + patch.provenance.parentId}>Source patch</a>{/if}</p>
            {/if}
            {#if patch.description}<p class="patch-library-intro">{patch.description}</p>{/if}
            <p><a href={'/patches/' + patch.id + '?view=details'}>Patch details</a> · <a href="/patches">Public patches</a></p>
            <noscript>
                <p>Enable JavaScript to play this rack.</p>
                {#if patch.images?.thumbnail}
                    <a class="patch-preview-frame" href={'/patches/' + patch.id + '?view=details'}>
                        <img src={patch.images.thumbnail} alt={'Rack for ' + patch.name} />
                    </a>
                {/if}
            </noscript>
        {:else if status === 404}
            <p>Patch unavailable. Sign in if it belongs to you.</p>
            <p><a href="/patches">Browse public patches</a> · <a href="/">Open the rack</a></p>
        {:else}
            <p>Saved patches are temporarily unavailable. Please try again.</p>
            <p><a href="/patches">Browse public patches</a> · <a href="/">Open the rack</a></p>
        {/if}
    </div>
</header>
