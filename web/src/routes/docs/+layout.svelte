<script>
    import ReadingLayout from '#lib/ReadingLayout.svelte';
    let { data, children } = $props();
</script>

<ReadingLayout navigation={data.navigation}>{@render children()}</ReadingLayout>
