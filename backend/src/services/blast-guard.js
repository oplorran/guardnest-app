const pool = require('../database');

// Teto DIÁRIO global de disparo frio.
//
// Por que existe: o teto por pessoa (BLAST_FREQ_CAP) não limita volume. Com a
// base atual, 1 e-mail/pessoa/24h ainda dá ~140k/dia. Em 20-21/08 o volume foi
// de 14k para 353k/dia e a reputação do domínio caiu junto: a abertura ficou em
// 2% e o e-mail de acesso pós-compra — que sai do MESMO domínio — passou a cair
// em spam. A conversão de comprador em conta caiu de 55% para 20% nos dois dias.
// Enquanto transacional e disparo frio dividem domínio, volume alto de blast é
// prejuízo: perde-se a entrega do produto pago.
const DEFAULT_MAX = 60000;
const CACHE_TTL_MS = 60 * 1000;

function dailyMax() {
    const n = parseInt(process.env.BLAST_DAILY_MAX || String(DEFAULT_MAX), 10);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX;
}

let _cache = { at: 0, n: 0 };

async function sentLast24h() {
    if (Date.now() - _cache.at < CACHE_TTL_MS) return _cache.n;
    // blast_app_console* fica de fora: é o convite/acesso de quem JÁ pagou, o
    // e-mail que a gente mais precisa que chegue. Volume baixo (~1,5k/dia) e não
    // é disparo frio, então não deve competir pelo orçamento nem ser pausado.
    const r = await pool.query(`
        SELECT COUNT(*)::int AS n FROM email_dispatch_log
        WHERE status='sent' AND sent_at > NOW() - INTERVAL '24 hours'
          AND category LIKE 'blast_%'
          AND category NOT LIKE 'blast_app_console%'`);
    _cache = { at: Date.now(), n: r.rows[0]?.n || 0 };
    return _cache.n;
}

// Quantos e-mails o driver pode pegar neste tick. 0 = pausa até o teto liberar.
// Falha de leitura libera o lote: um soluço de banco não deve parar a receita.
async function budgetFor(batch, label = 'blast') {
    try {
        const used = await sentLast24h();
        const left = dailyMax() - used;
        if (left <= 0) {
            console.log(`[blast-guard] ${label} PAUSADO: ${used}/${dailyMax()} e-mails nas últimas 24h`);
            return 0;
        }
        return Math.min(batch, left);
    } catch (e) {
        console.error(`[blast-guard] leitura do teto falhou (${e.message}) — liberando lote`);
        return batch;
    }
}

// Teto por pessoa, como cláusula reutilizável. Os drivers de admin-blast-extra
// não tinham essa checagem e vazavam envios (pior caso medido: 16 e-mails para
// a mesma pessoa em 30h, com o teto configurado em 4).
function freqCap() {
    const n = parseInt(process.env.BLAST_FREQ_CAP ?? '1', 10);
    return Number.isFinite(n) && n >= 1 && n <= 20 ? n : 1;
}

function freqWindowHours() {
    const n = parseInt(process.env.BLAST_FREQ_WINDOW_HOURS || '24', 10);
    return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24;
}

// Cláusula SQL: descarta quem já bateu o teto na janela. `emailCol` é a coluna
// de e-mail (já em minúsculas) da query que a recebe.
function freqCapClause(emailCol) {
    return `NOT EXISTS (
        SELECT 1 FROM email_dispatch_log fc
        WHERE LOWER(fc.email) = ${emailCol}
          AND fc.status='sent'
          AND fc.sent_at > NOW() - INTERVAL '${freqWindowHours()} hours'
        GROUP BY LOWER(fc.email)
        HAVING COUNT(*) >= ${freqCap()}
    )`;
}

// Cláusula SQL de higiene: descarta e-mails já marcados como NÃO-enviáveis pela
// validação (ZeroBounce) no cache `email_validation`. Protege o domínio novo de
// bounce. `emailCol` é a coluna de e-mail já em minúsculas. Só age quando há
// registro ruim em cache; e-mails ainda não validados passam normalmente.
function hygieneClause(emailCol) {
    return `NOT EXISTS (
        SELECT 1 FROM email_validation ev
        WHERE ev.email = ${emailCol}
          AND ev.sendable = false
    ) AND ${globalBlockClause(emailCol)}`;
}

// Cláusula SQL: descarta e-mails na blocklist global (`global_blocks`).
// `emailCol` é a coluna de e-mail já em minúsculas. Reutilizável em qualquer
// query de audiência, mesmo as que não usam a higiene completa.
function globalBlockClause(emailCol) {
    return `NOT EXISTS (
        SELECT 1 FROM global_blocks gb
        WHERE gb.active = true AND gb.email IS NOT NULL
          AND LOWER(gb.email) = ${emailCol}
    )`;
}

module.exports = { budgetFor, sentLast24h, dailyMax, freqCap, freqWindowHours, freqCapClause, hygieneClause, globalBlockClause };
