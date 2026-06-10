/**
 * Runtime-editable settings backed by the app_settings key-value table.
 * Loaded into an in-memory cache at startup; reads are synchronous (cache),
 * writes persist to DB and update the cache so changes apply instantly across
 * the process WITHOUT a redeploy.
 *
 * Known keys:
 *   cloaking_white_urls      -> newline/comma separated white-page URLs (pool)
 *   cloaking_white_strategy  -> 'random' | 'rotate' | 'domain'
 *   cloaking_white_mode      -> 'redirect' | 'inline'
 *   front_domains            -> comma separated hostnames allowed to call paid APIs
 */
const pool = require('./../database');

const cache = new Map();
let loaded = false;

async function load() {
    try {
        const r = await pool.query('SELECT key, value FROM app_settings');
        cache.clear();
        for (const row of r.rows) cache.set(row.key, row.value);
        loaded = true;
        console.log(`⚙️ app_settings loaded (${cache.size} keys)`);
    } catch (e) {
        console.error('⚠️ app_settings load failed:', e.message);
    }
    return loaded;
}

function get(key, fallback = null) {
    const v = cache.get(key);
    return v === undefined || v === null ? fallback : v;
}

async function set(key, value) {
    const v = value == null ? '' : String(value);
    cache.set(key, v);
    await pool.query(
        `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [key, v]
    );
    return v;
}

function getAll() {
    return Object.fromEntries(cache.entries());
}

// Parse a setting holding a list (newline or comma separated) into trimmed items.
function getList(key) {
    return get(key, '')
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean);
}

module.exports = { load, get, set, getAll, getList, isLoaded: () => loaded };
