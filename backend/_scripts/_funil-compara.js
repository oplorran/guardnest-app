/**
 * Compara a queda etapa-a-etapa do funil de Tinder com o de Instagram.
 * Usa furthest_step_rank (mesma escala nos dois: 1 busca .. 7 checkout).
 */
const pool = require('../src/database');

const DIAS = Number(process.argv[2] || 30);

async function funil(tabela, rotulos) {
    const uid = `COALESCE(visitor_id, 'id:' || id::text)`;
    const { rows } = await pool.query(`
        WITH v AS (
            SELECT ${uid} AS u,
                   MAX(COALESCE(furthest_step_rank, 1)) AS rank,
                   BOOL_OR(email IS NOT NULL) AS tem_email,
                   BOOL_OR(converted = true)  AS conv
            FROM ${tabela}
            WHERE created_at > NOW() - INTERVAL '${DIAS} days'
            GROUP BY ${uid}
        )
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE rank >= 2)::int AS r2,
               COUNT(*) FILTER (WHERE rank >= 3)::int AS r3,
               COUNT(*) FILTER (WHERE rank >= 4)::int AS r4,
               COUNT(*) FILTER (WHERE rank >= 5)::int AS r5,
               COUNT(*) FILTER (WHERE rank >= 6)::int AS r6,
               COUNT(*) FILTER (WHERE rank >= 7)::int AS r7,
               COUNT(*) FILTER (WHERE tem_email)::int AS emails,
               COUNT(*) FILTER (WHERE conv)::int      AS conv
        FROM v
    `);
    const r = rows[0] || {};
    const t = r.total || 0;
    const pct = (n) => (t ? ((n / t) * 100).toFixed(1) + '%' : '—');
    console.log(`\n═══ ${tabela}  (${DIAS}d) ═══`);
    console.log(`  visitantes que buscaram : ${t}`);
    const seq = [['r2', rotulos[0]], ['r3', rotulos[1]], ['r4', rotulos[2]],
                 ['r5', 'lead-capture'], ['r6', 'cta'], ['r7', 'checkout']];
    let ant = t;
    for (const [k, nome] of seq) {
        const n = r[k] || 0;
        const passo = ant ? ((n / ant) * 100).toFixed(1) + '%' : '—';
        console.log(`  ${String(nome).padEnd(24)} ${String(n).padStart(6)}  ${pct(n).padStart(7)} do topo  | passo anterior→aqui: ${passo}`);
        ant = n;
    }
    console.log(`  e-mails capturados      : ${r.emails || 0}  (${pct(r.emails || 0)})`);
    console.log(`  convertidos (compra)    : ${r.conv || 0}  (${pct(r.conv || 0)})`);
}

(async () => {
    try {
        await funil('insta_stalker_leads', ['analyzing', 'feed', 'direct']);
        // Nota: no Tinder o e-mail (rank 5) vem ANTES de matches/chat (rank 4)
        // desde set/2026 — a coluna de rank continua monotônica, só a ordem de
        // leitura mudou.
        await funil('tinder_spy_leads', ['analyzing', 'profile (ou deck)', 'matches/chat']);
    } catch (e) {
        console.error('erro:', e);
    }
    process.exit(0);
})();
