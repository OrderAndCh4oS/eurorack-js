import assets from '../.generated/rack-assets.json';

export function handle({ event, resolve }) {
    if (event.platform) Object.assign(event.locals, event.platform);
    event.locals.rackAssets = assets;
    return resolve(event);
}

export function handleError({ error, event, status }) {
    console.error('SvelteKit request failed', {
        method: event.request.method,
        path: event.url.pathname,
        status,
        name: error?.name || 'Error',
        code: typeof error?.code === 'string' ? error.code : undefined
    });
    return { message: 'This page is temporarily unavailable. Try again later.' };
}
