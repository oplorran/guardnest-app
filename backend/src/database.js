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
    // (perda de venda). max=10 deixava folga, mas os crons de blast disparam todos
    // no mesmo tick de 5min, abrem queries de 10-18s e tomavam as 10 conexões: o
    // painel do admin entrava na fila e morria em "Query read timeout" (20s) mesmo
    // com a query dele rodando em ~166ms isolada. max=20 (o Postgres do Railway
    // aceita 103) dá folga para os crons e para o admin ao mesmo tempo, e o
    // statement_timeout curto continua segurando o que passar disso.
    max: 20,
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

/**
 * Pool separado para as consultas pesadas de LEITURA do admin (analytics do
 * painel de afiliados, relatórios).
 *
 * Motivo: o pool principal serve funil, postbacks e os crons de blast. Os crons
 * disparam em bloco de 5 em 5 minutos e cada um abre queries de 10-18s; com o
 * pool compartilhado, as leituras do admin entravam na fila e estouravam os 20s
 * de statement_timeout — mesmo rodando em ~166ms quando medidas isoladas. Aqui o
 * timeout é de 90s e as conexões são próprias, então um relatório nunca disputa
 * vaga com um blast.
 *
 * max=5 é de propósito: é leitura de uma pessoa só, não precisa de mais, e o
 * total (20 do pool principal + 5 deste) fica muito abaixo do limite de 103.
 */
const poolLeitura = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    statement_timeout: 90000,
    query_timeout: 90000,
    options: '-c max_parallel_workers_per_gather=0'
});

poolLeitura.on('error', (err) => {
    console.error('⚠️ Pool de leitura: erro inesperado (conexão será trocada):', err.message);
});

// Mesma política de retry do pool principal, mas sobre o pool de leitura.
async function queryRetryLeitura(text, params, maxRetries = 2) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await poolLeitura.query(text, params);
        } catch (err) {
            if (attempt < maxRetries && isRetryable(err)) {
                await new Promise(r => setTimeout(r, (attempt + 1) * 500));
                continue;
            }
            throw err;
        }
    }
}
poolLeitura.queryRetry = queryRetryLeitura;

pool.leitura = poolLeitura;

module.exports = pool;
