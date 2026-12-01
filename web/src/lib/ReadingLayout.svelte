<script>
    let { navigation, children, contact = false } = $props();
</script>

<svelte:head>
    <link rel="preload" href="/fonts/space-grotesk-bold-latin.24928473.woff2" as="font" type="font/woff2" crossorigin="anonymous" />
    <link rel="stylesheet" href="/styles/industrial-theme.css" />
    <script type="module" blocking="render" src="/js/app/theme-mode.js"></script>
    <link rel="stylesheet" href="/styles/patch-library.css" />
    <link rel="stylesheet" href="/styles/site.css" />
    <link rel="stylesheet" href="/styles/docs.css" />
    <script type="module" src="/js/ui/content-page.js"></script>
</svelte:head>

<a class="site-skip-link" href="#main-content">Skip to content</a>
{@html navigation}
{@render children()}
<footer class="site-footer">
    <span>Eurorack JS · A modular synthesizer in your browser</span>
    <nav aria-label="Footer">
        <a href="/docs">Docs</a>
        <a href="https://github.com/OrderAndCh4oS/eurorack-js">GitHub</a>
        <a href="/privacy-policy">Privacy</a>
        <a href="/terms-of-service">Terms</a>
        {#if contact}<a href="mailto:support@orderandchaos.xyz">Contact</a>{/if}
    </nav>
</footer>
