// JSONB holds the versioned application envelope; SQL indexes enforce identities and requests.
// All mutations use one short advisory transaction lock. This deliberately favors correctness
// at hobby-project traffic; it can be replaced with ordered owner/record locks if traffic grows.
export class PostgresStore {
    constructor(pool, client = null) { this.pool = pool; this.client = client; }
    query(sql, values = []) { return (this.client || this.pool).query(sql, values); }
    async _runTransaction(work, { readOnly = false } = {}) {
        if (this.client) throw new Error('Nested database transactions are not supported.');
        const client = await this.pool.connect();
        let releaseError;
        try {
            await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
            if (!readOnly) await client.query('SELECT pg_advisory_xact_lock(716335822)');
            const result = await work(new PostgresStore(this.pool, client));
            await client.query('COMMIT');
            return result;
        } catch (error) {
            try { await client.query('ROLLBACK'); }
            catch (rollbackError) {
                releaseError = rollbackError;
                console.error('Database rollback failed', {
                    readOnly,
                    name: rollbackError?.name || 'Error',
                    code: typeof rollbackError?.code === 'string' ? rollbackError.code : undefined
                });
            }
            throw error;
        } finally { client.release(releaseError); }
    }
    transaction(work) { return this._runTransaction(work, { readOnly: false }); }
    readTransaction(work) { return this._runTransaction(work, { readOnly: true }); }
    async getPatch(id) { return (await this.query('SELECT data FROM patch_records WHERE id=$1', [id])).rows[0]?.data; }
    async getImageAccess(patchId, previewId) {
        // One statement gives a consistent snapshot without taking the global write
        // lock or transferring the patch's rack state for each thumbnail request.
        return (await this.query(`SELECT p.data->>'ownerId' AS "ownerId", p.data->>'visibility' AS visibility,
            p.data->>'previewId' AS "previewId", p.data->>'stateHash' AS "stateHash", v.data->'variants' AS variants
            FROM patch_records p JOIN patch_previews v ON v.id=p.data->>'previewId'
                AND v.data->>'stateHash'=p.data->>'stateHash'
            WHERE p.id=$1 AND v.id=$2`, [patchId, previewId])).rows[0];
    }
    async getPatches(ids) { return ids.length ? (await this.query('SELECT data FROM patch_records WHERE id=ANY($1::text[])', [ids])).rows.map(row => row.data) : []; }
    async getPatchOwners(ids) {
        return new Map(ids.length ? (await this.query('SELECT patch_id, owner_id FROM patch_requests WHERE patch_id=ANY($1::text[])', [ids])).rows.map(row => [row.patch_id, row.owner_id]) : []);
    }
    async getProfiles(ids) {
        return new Map(ids.length ? (await this.query('SELECT user_id AS id, name FROM patch_profiles WHERE user_id=ANY($1::text[])', [ids])).rows.map(row => [row.id, row]) : []);
    }
    async putProfile(profile) {
        await this.query('INSERT INTO patch_profiles(user_id,name,updated_at) VALUES($1,$2,$3) ON CONFLICT(user_id) DO UPDATE SET name=EXCLUDED.name, updated_at=EXCLUDED.updated_at', [profile.id, profile.name, profile.updatedAt]);
    }
    async putPatch(record) {
        await this.query('INSERT INTO patch_records(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data', [record.id, record]);
        await this.query('INSERT INTO patch_requests(owner_id,request_id,patch_id,request_hash) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [record.ownerId, record.requestId, record.id, record.requestHash]);
    }
    async deletePatch(id) { await this.query('DELETE FROM patch_records WHERE id=$1', [id]); }
    async findRequest(ownerId, requestId) {
        const result = (await this.query('SELECT p.data,r.patch_id,r.request_hash FROM patch_requests r LEFT JOIN patch_records p ON p.id=r.patch_id WHERE r.owner_id=$1 AND r.request_id=$2', [ownerId, requestId])).rows[0];
        return result ? result.data || { id: result.patch_id, requestHash: result.request_hash, deleted: true } : undefined;
    }
    async listPatches({ ownerId, publicOnly, query = '', sort, asOf, since, direction, boundary, limit }) {
        // Only these server-selected SQL fragments vary; all request values remain parameters.
        const operator = direction === 'previous' ? '>' : '<';
        const order = direction === 'previous' ? 'ASC' : 'DESC';
        const values = [ownerId || null, !!publicOnly, query, asOf];
        let score = '0';
        if (sort === 'popular') {
            values.push(since);
            const sinceParam = `$${values.length}`;
            score = `(SELECT count(*)::int FROM patch_likes l WHERE l.patch_id=p.id
            AND l.created_at <= $4::timestamptz AND (${sinceParam}::timestamptz IS NULL OR l.created_at >= ${sinceParam}::timestamptz))`;
        }
        values.push(boundary?.id || null, boundary?.score ?? null, limit);
        const [boundaryId, boundaryScore, limitParam] = [values.length - 2, values.length - 1, values.length].map(n => `$${n}`);
        return (await this.query(`WITH ranked AS (
            SELECT p.id, p.data, ${score} AS score FROM patch_records p
            LEFT JOIN patch_profiles profile ON profile.user_id=p.data->>'ownerId'
            WHERE ($1::text IS NULL OR p.data->>'ownerId'=$1) AND (NOT $2::boolean OR p.data->>'visibility'='public')
            AND ($3 = '' OR strpos(lower(concat(p.data->>'name',' ',p.data->>'description',' ',COALESCE(profile.name,p.data->>'authorName'))),lower($3))>0)
            AND (p.data->>'createdAt')::timestamptz <= $4::timestamptz
        ) SELECT data, score FROM ranked
            WHERE (${boundaryId}::text IS NULL OR (score, id) ${operator} (${boundaryScore}::int, ${boundaryId}::text))
            ORDER BY score ${order}, id ${order} LIMIT ${limitParam}`,
        values)).rows.map(row => ({ ...row.data, popularityCount: row.score }));
    }
    async totals(ownerId) {
        const result = await this.query(`SELECT count(*)::int AS count, COALESCE(sum((data->>'stateBytes')::int),0)::bigint AS "stateBytes",
            (SELECT COALESCE(sum((data->>'bytes')::int),0)::bigint FROM patch_previews WHERE data->>'ownerId'=$1) AS "imageBytes"
            FROM patch_records WHERE data->>'ownerId'=$1`, [ownerId]);
        return Object.fromEntries(Object.entries(result.rows[0]).map(([k, v]) => [k, Number(v)]));
    }
    async getPreview(id) { return (await this.query('SELECT data FROM patch_previews WHERE id=$1', [id])).rows[0]?.data; }
    async putPreview(record) { await this.query('INSERT INTO patch_previews(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data', [record.id, record]); }
    async deletePreview(id) { await this.query('DELETE FROM patch_previews WHERE id=$1', [id]); }
    async listPreviews() { return (await this.query('SELECT data FROM patch_previews')).rows.map(r => r.data); }
    async listUnusedPreviews(beforeISO, limit = 25) {
        if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new RangeError('Preview cleanup batch must be between 1 and 25.');
        return (await this.query(`SELECT v.data FROM patch_previews v
            WHERE (v.data->>'createdAt')::timestamptz < $1::timestamptz
                AND NOT EXISTS (SELECT 1 FROM patch_records p WHERE p.data->>'previewId'=v.id)
            ORDER BY (v.data->>'createdAt')::timestamptz, v.id LIMIT $2`, [beforeISO, limit])).rows.map(row => row.data);
    }
    async objectReferences(key) { return (await this.query("SELECT count(*)::int AS count FROM patch_previews WHERE EXISTS (SELECT 1 FROM jsonb_each(data->'variants') v WHERE v.value->>'key'=$1)", [key])).rows[0].count; }
    async addGarbage(key) { await this.query('INSERT INTO patch_image_garbage(key) VALUES($1) ON CONFLICT DO NOTHING', [key]); }
    async listGarbage(limit = 75) {
        if (!Number.isInteger(limit) || limit < 1 || limit > 75) throw new RangeError('Image cleanup batch must be between 1 and 75.');
        return (await this.query('SELECT key FROM patch_image_garbage ORDER BY created_at,key LIMIT $1', [limit])).rows.map(row => row.key);
    }
    async garbageCount() { return (await this.query('SELECT count(*)::int AS count FROM patch_image_garbage')).rows[0].count; }
    async deleteGarbage(key) { await this.query('DELETE FROM patch_image_garbage WHERE key=$1', [key]); }
    async setLike(patchId, userId, liked, createdAt = new Date().toISOString()) {
        if (liked) await this.query('INSERT INTO patch_likes(patch_id,user_id,created_at) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [patchId, userId, createdAt]);
        else await this.query('DELETE FROM patch_likes WHERE patch_id=$1 AND user_id=$2', [patchId, userId]);
    }
    async likes(patchId, userId) {
        return (await this.query('SELECT count(*)::int AS "likeCount", COALESCE(bool_or(user_id=$2),false) AS "likedByMe" FROM patch_likes WHERE patch_id=$1', [patchId, userId || ''])).rows[0];
    }
    async likesFor(patchIds, userId) {
        const counts = new Map(patchIds.map(patchId => [patchId, { likeCount: 0, likedByMe: false }]));
        if (!counts.size) return counts;
        const { rows } = await this.query(`SELECT patch_id, count(*)::int AS "likeCount",
            COALESCE(bool_or(user_id=$2),false) AS "likedByMe" FROM patch_likes
            WHERE patch_id=ANY($1::text[]) GROUP BY patch_id`, [[...counts.keys()], userId || '']);
        for (const { patch_id, likeCount, likedByMe } of rows) counts.set(patch_id, { likeCount, likedByMe });
        return counts;
    }
    async consumeRate(key, bucket, maximum) {
        const result = await this.query('INSERT INTO patch_rate_limits(key,bucket,count) VALUES($1,$2,1) ON CONFLICT(key,bucket) DO UPDATE SET count=patch_rate_limits.count+1 RETURNING count', [key, bucket]);
        return result.rows[0].count <= maximum;
    }
    async pruneRates(beforeBucket) {
        await this.query('DELETE FROM patch_rate_limits WHERE bucket < $1', [beforeBucket]);
    }
}
