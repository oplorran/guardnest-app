/**
 * Database pool configuration
 * Railway's PostgreSQL proxy drops idle TCP connections.
 * keepAlive + short idle timeout prevents stale connections.
 */
const { Pool } = require('pg');

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    // max=25 estava estourando o limite de conexões do Postgres ("sorry, too many
    // clients already"), principalmente durante deploys (instância antiga + nova
    // se sobrepõem = 2x conexões) e picos de admin/funil. Isso derrubava postbacks
    // (perda de venda). max=10 deixa folga mesmo com sobreposição de instâncias.
    max: 10,
    idleTimeoutMillis: 15000,
    connectionTimeoutMillis: 30000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    statement_timeout: 20000,
    query_timeout: 20000,
    // Desliga PARALLEL QUERY em toda conexão. O Postgres do Railway tem /dev/shm
    // pequeno; queries pesadas (ex.: /api/admin/recovery/*, analytics do painel)
    // com workers paralelos tentam alocar um segmento de memória compartilhada
    // (DSM) em /dev/shm e falham com "could not resize shared memory segment ...
    // No space left on device" (HTTP 500). Sem paralelismo não há alocação em
    // /dev/shm. Em um banco deste porte, paralelismo agrega pouco e só causa falha.
    options: '-c max_parallel_workers_per_gather=0'
});

pool.on('error', (err) => {
    console.error('⚠️ Unexpected database pool error (connection will be replaced):', err.message);
});

const RETRYABLE_CODES = new Set([
    'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'CONNECTION_ENDED',
    // Postgres server-side transient states:
    '53300', // too_many_connections ("sorry, too many clients already")
    '53400', // configuration_limit_exceeded
    '57P03', // cannot_connect_now (server starting up)
    '08006', // connection_failure
    '08001', // sqlclient_unable_to_establish_sqlconnection
    '08004'  // sqlserver_rejected_establishment_of_sqlconnection
]);

function isRetryable(err) {
    if (!err) return false;
    const msg = err.message || '';
    if (err.code && RETRYABLE_CODES.has(err.code)) return true;
    if (msg.includes('Connection terminated')) return true;
    if (msg.includes('connection timeout')) return true;
    if (msg.includes('timeout exceeded')) return true;
    if (msg.includes('too many clients')) return true;
    if (msg.includes('terminating connection')) return true;
    if (err.cause && isRetryable(err.cause)) return true;
    return false;
}

/**
 * Execute a query with automatic retry on transient connection errors.
 * Drop-in replacement for pool.query().
 */
async function queryWithRetry(text, params, maxRetries = 2) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await pool.query(text, params);
        } catch (err) {
            if (attempt < maxRetries && isRetryable(err)) {
                const delay = (attempt + 1) * 500;
                console.warn(`⚠️ DB query retry ${attempt + 1}/${maxRetries} after ${err.message}`);
                await new Promise(r => setTimeout(r, delay));
                continue;
            }
            throw err;
        }
    }
}

pool.queryRetry = queryWithRetry;
// Exposto p/ handlers (ex.: postbacks) decidirem se devem responder 5xx (e deixar
// o provedor reenviar o webhook) em vez de engolir o erro como sucesso.
pool.isTransientDbError = isRetryable;

module.exports = pool;
