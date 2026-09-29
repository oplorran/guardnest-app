'use strict';
/**
 * FAXINA DIÁRIA DOS LOGS TÉCNICOS.
 *
 * Em 27/set o zapspy-db passou de 90% dos 15 GB: nenhum log técnico tinha
 * prazo, então tudo crescia ~300 MB/dia desde a criação do banco (28/ago).
 * Aqui apaga, uma vez por dia, o que passou do prazo de cada tabela (PRAZO).
 * Só entram logs de diagnóstico — nada de funil, venda, lead ou e-mail.
 * As telas do admin que abrem 60/90 dias passam a mostrar só os 30 mais recentes.
 *
 * O DELETE marca o espaço como reutilizável (o arquivo não encolhe); com prazo
 * fixo a tabela para de crescer e passa a reaproveitar o próprio espaço.
 *
 * Kill switch: LOG_RETENTION=0.
 */
const pool = require('../database');

const DIAS = Math.max(7, parseInt(process.env.LOG_RETENTION_DIAS || '30', 10) || 30);
// capi_event_logs guarda 90 dias: o postback busca ali o fbc/fbp do primeiro PageView
// quando o lead nao tem, e o clique do Facebook vale 90 dias.
const PRAZO = { external_api_logs: DIAS, capi_event_logs: Math.max(90, DIAS), whatsapp_check_logs: DIAS };
const TABELAS = Object.keys(PRAZO);
const LOCK_ID = 7318062;

async function faxina() {
    const cli = await pool.connect();
    try {
        const { rows } = await cli.query('SELECT pg_try_advisory_lock($1) ok', [LOCK_ID]);
        if (!rows[0].ok) return null;
        const apagados = {};
        try {
            for (const t of TABELAS) {
                const r = await cli.query(`DELETE FROM ${t} WHERE created_at < now() - make_interval(days => $1)`, [PRAZO[t]])
                    .catch((e) => { console.error(`[log-retention] ${t}:`, e.message); return { rowCount: 0 }; });
                apagados[t] = r.rowCount;
            }
        } finally {
            await cli.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
        }
        console.log('🧹 [log-retention] apagados:', JSON.stringify(apagados));
        return apagados;
    } finally {
        cli.release();
    }
}

function start() {
    if (process.env.LOG_RETENTION === '0') { console.log('🧹 [log-retention] desligado (LOG_RETENTION=0)'); return; }
    const roda = () => faxina().catch((e) => console.error('[log-retention]', e.message));
    setTimeout(roda, 10 * 60 * 1000).unref();
    setInterval(roda, 24 * 60 * 60 * 1000).unref();
    console.log(`🧹 [log-retention] ligado (${TABELAS.map((t) => t + ' > ' + PRAZO[t] + 'd').join(', ')}, 1×/dia)`);
}

module.exports = { start, faxina, TABELAS, PRAZO };
