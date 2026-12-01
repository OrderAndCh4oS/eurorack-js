import { MemoryStore } from '../../server/storage/memory-store.js';
import { MemoryImageStore, createLocalImageStore } from '../../server/storage/local-image-store.js';
import { createHandler } from '../../server/handlers/dev-handler.js';
import { createPatchService } from '../../server/services/patch-service.js';

// Imported only by an explicit test/dev harness. Production has no route, cookie or
// environment fallback that enables this identity provider.
export function createTestBackend({ baseUrl = 'http://127.0.0.1:4173', imageDirectory } = {}) {
    if (process.env.NODE_ENV !== 'test' || process.env.VERCEL) throw new Error('The test backend requires NODE_ENV=test and cannot run on Vercel.');
    const users = {
        alice: { id: 'fixture-alice', name: 'Alice' },
        bob: { id: 'fixture-bob', name: 'Bob' },
        gallery: { id: 'fixture-gallery', name: 'Gallery owner' }
    };
    const store = new MemoryStore();
    const imageStore = imageDirectory ? createLocalImageStore(imageDirectory) : new MemoryImageStore();
    const authenticate = async request => {
        const value = /(?:^|;\s*)eurorack-test-user=(alice|bob|gallery)(?:;|$)/.exec(request.headers.get('cookie') || '')?.[1];
        return users[value] || null;
    };
    const renderPreviews = async (state, modes) => {
        const { renderPatchPreviews } = await import('../../server/rendering/render-patch-previews.js');
        return renderPatchPreviews(state, modes);
    };
    const service = createPatchService({ store, imageStore, renderPreviews });
    return { handler: createHandler({ store, imageStore, authenticate, baseUrl, service }), service, store, imageStore, users };
}
