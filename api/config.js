import { readConfig } from '../server/runtime/config.js';
import { route, vercelHandler } from '../server/middleware/index.js';
import { createConfigHandler } from '../server/handlers/config.js';

export default vercelHandler(
    route({
        'GET /api/config': createConfigHandler({
            enabled: () => readConfig().enabled,
            authMethods: () => readConfig().authMethods,
            imagesEnabled: () => readConfig().imagesEnabled
        })
    }),
    {
        functionPaths: null,
        label: 'Config request failed',
        unavailableMessage: 'Configuration is temporarily unavailable. Try again later.'
    }
);
