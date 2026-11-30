import assets from '../.generated/rack-assets.json';

export function handle({ event, resolve }) {
    if (event.platform) Object.assign(event.locals, event.platform);
    event.locals.rackAssets = assets;
    return resolve(event);
}
