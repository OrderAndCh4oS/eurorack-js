export function handle({ event, resolve }) {
    if (event.platform) Object.assign(event.locals, event.platform);
    return resolve(event);
}
