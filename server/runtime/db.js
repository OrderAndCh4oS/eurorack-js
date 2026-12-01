import { readConfig } from './config.js';
import { errorSummary } from '../middleware/fn/error-boundary.js';

let poolPromise;
let storePromise;

export function getProductionConfig() {
    return readConfig();
}

export function getPool() {
    const config = readConfig();
    if (!config.enabled) return Promise.resolve(null);
    if (!poolPromise) {
        const pending = (async () => {
            const { Pool } = await import('pg');
            const pool = new Pool({
                connectionString: config.databaseUrl,
                max: 5,
                idleTimeoutMillis: 20000,
                connectionTimeoutMillis: 10000,
                query_timeout: 15000,
                statement_timeout: 15000,
                lock_timeout: 10000
            });
            pool.on('error', error => {
                console.error('Database pool error', errorSummary(error));
            });
            return pool;
        })().catch(error => {
            if (poolPromise === pending) poolPromise = undefined;
            console.error('Database pool initialization failed', errorSummary(error));
            throw error;
        });
        poolPromise = pending;
    }
    return poolPromise;
}

export function getStore() {
    const config = readConfig();
    if (!config.enabled) return Promise.resolve(null);
    if (!storePromise) {
        const pending = (async () => {
            const [pool, { PostgresStore }] = await Promise.all([getPool(), import('../storage/postgres-store.js')]);
            return new PostgresStore(pool);
        })().catch(error => {
            if (storePromise === pending) storePromise = undefined;
            throw error;
        });
        storePromise = pending;
    }
    return storePromise;
}
