import { LIMITS } from '../services/primitives.js';
import { json } from '../middleware/fn/error-boundary.js';

function readOption(value) {
    return typeof value === 'function' ? value() : value;
}

export function createConfigHandler({
    enabled = true,
    authMethods = { google: true, magicLink: false },
    imagesEnabled = false,
    configurationMessage
} = {}) {
    return async () => {
        const isEnabled = !!readOption(enabled);
        const message = readOption(configurationMessage);
        return json({
            enabled: isEnabled,
            authEnabled: isEnabled,
            authMethods: isEnabled ? readOption(authMethods) : { google: false, magicLink: false },
            imagesEnabled: isEnabled && !!readOption(imagesEnabled),
            limits: LIMITS,
            ...(!isEnabled ? { message: message || 'Account saving is unavailable. Try again later.' } : {})
        });
    };
}
