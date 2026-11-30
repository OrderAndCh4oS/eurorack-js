import { manifest } from '#lib/server/documentation.js';

export const load = () => ({ head: manifest.directoryHead, families: manifest.families });
