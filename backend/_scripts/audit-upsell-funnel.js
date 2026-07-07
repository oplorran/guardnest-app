/* eslint-disable */
// READ-ONLY. Reconstrói o funil de upsell a partir dos eventos de tracking
// (funnel_events) + cobranças reais (transactions), para achar ONDE vaza a
// conversão: página vista -> revelada (pós-overlay) -> clique -> cobrança ->
// aprovada. Quebra o passo view->clique por DISPOSITIVO (iOS / in-app FB-IG /
// Android / Desktop) para testar a hipótese de 1-clique quebrando no iOS.
//
// Nada é alterado no banco.
// Rodar:  railway run -- node backend/_scripts/audit-upsell-funnel.js [dias]
//         (default: 1 = só hoje, fuso America/Sao_Paulo)
const { Client } = require('pg');

const TZ = 'America/Sao_Paulo';
const DAYS = Math.min(Math.max(parseInt(process.argv[2] || '1', 10) || 1, 1), 90);

// Janela: se dias=1, usa o começo do dia (fuso BR) para bater com o painel.
const SINCE_SQL = DAYS === 1
    ? `date_trunc('day', now() AT TIME ZONE '${TZ}') AT TIME ZONE '${TZ}'`
    : `now() - interval '${DAYS} days'`;

// Classificador de dispositivo a partir do user-agent.
const DEV_CASE = `
    CASE
        WHEN user_agent ~* 'FBAN|FBAV|FB_IAB|FBIOS|Instagram|Line/|MicroMessenger' THEN 'in-app (FB/IG)'
        WHEN user_agent ~* 'iPhone|iPad|iPod'                                      THEN 'iOS Safari/webview'
        WHEN user_agent ~* 'Android'                                               THEN 'Android'
        WHEN user_agent ~* 'Windows|Macintosh|X11|Linux'                           THEN 'Desktop'
        ELSE 'outro/sem-UA'
    END`;

function pct(n, d) { return d ? ((n / d) * 100).toFixed(1) + '%' : '—'; }
function pad(s, n) { return String(s).padEnd(n); }
function padl(s, n) { return String(s).padStart(n); }

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();

    const label = DAYS === 1 ? 'HOJE (fuso BR)' : `últimos ${DAYS} dias`;
    console.log(`\n================ AUDITORIA FUNIL DE UPSELL — ${label} ================\n`);

    // 1) Funil por passo (visitantes ÚNICOS) direto do tracking.
    //    clique = accepted OU declined (no modo sem preço, os dois compram).
    const funnelQ = await c.query(`
        WITH ev AS (
            SELECT visitor_id, event
              FROM funnel_events
             WHERE event LIKE 'upsell_%' AND created_at >= ${SINCE_SQL}
        )
        SELECT n,
               count(DISTINCT v_view)  AS viewed,
               count(DISTINCT v_ready) AS ready,
               count(DISTINCT v_click) AS clicked
          FROM generate_series(1,7) AS n
          LEFT JOIN LATERAL (
              SELECT visitor_id AS v_view  FROM ev WHERE event = 'upsell_'||n||'_view'
          ) a ON true
          LEFT JOIN LATERAL (
              SELECT visitor_id AS v_ready FROM ev WHERE event = 'upsell_'||n||'_ready'
          ) b ON true
          LEFT JOIN LATERAL (
              SELECT visitor_id AS v_click FROM ev WHERE event IN ('upsell_'||n||'_accepted','upsell_'||n||'_declined')
          ) d ON true
         GROUP BY n ORDER BY n;
    `).catch(async () => {
        // Fallback simples caso o LATERAL não agrade a versão do PG.
        const rows = [];
        for (let n = 1; n <= 7; n++) {
            const r = await c.query(`
                SELECT
                  count(DISTINCT visitor_id) FILTER (WHERE event = 'upsell_${n}_view')     AS viewed,
                  count(DISTINCT visitor_id) FILTER (WHERE event = 'upsell_${n}_ready')    AS ready,
                  count(DISTINCT visitor_id) FILTER (WHERE event IN ('upsell_${n}_accepted','upsell_${n}_declined')) AS clicked
                FROM funnel_events
                WHERE event LIKE 'upsell_%' AND created_at >= ${SINCE_SQL}`);
            rows.push({ n, ...r.rows[0] });
        }
        return { rows };
    });

    // 2) Cobranças reais por produto (todas + aprovadas + recusadas).
    const txQ = await c.query(`
        SELECT product,
               count(*)::int AS attempts,
               count(*) FILTER (WHERE status = 'approved')::int AS approved,
               count(*) FILTER (WHERE status IN ('rejected','Rejeitado'))::int AS rejected
          FROM transactions
         WHERE created_at >= ${SINCE_SQL}
         GROUP BY product
         ORDER BY attempts DESC;
    `);

    console.log('━━━ TRACKING: visto → revelado(pós-overlay) → clicou (accept+decline) ━━━');
    console.log('  up   viewed   ready   clicked   view→click');
    for (const r of funnelQ.rows) {
        const viewed = +r.viewed || 0, ready = +r.ready || 0, clicked = +r.clicked || 0;
        if (viewed + ready + clicked === 0) continue;
        console.log(`  ${padl(r.n,2)}  ${padl(viewed,6)}  ${padl(ready,6)}  ${padl(clicked,7)}   ${pct(clicked, viewed)}`);
    }

    console.log('\n━━━ COBRANÇAS REAIS (transactions) por produto ━━━');
    console.log('  tentativas  aprov  recus   produto');
    for (const r of txQ.rows) {
        console.log(`  ${padl(r.attempts,10)}  ${padl(r.approved,5)}  ${padl(r.rejected,5)}   ${(r.product||'(sem)').slice(0,44)}`);
    }

    // 3) UP1 quebrado por DISPOSITIVO: onde o clique não vira cobrança?
    const devQ = await c.query(`
        WITH ev AS (
            SELECT visitor_id, event, ${DEV_CASE} AS dev
              FROM funnel_events
             WHERE created_at >= ${SINCE_SQL}
               AND event IN ('upsell_1_view','upsell_1_ready','upsell_1_accepted','upsell_1_declined')
        )
        SELECT dev,
               count(DISTINCT visitor_id) FILTER (WHERE event='upsell_1_view')  AS viewed,
               count(DISTINCT visitor_id) FILTER (WHERE event='upsell_1_ready') AS ready,
               count(DISTINCT visitor_id) FILTER (WHERE event IN ('upsell_1_accepted','upsell_1_declined')) AS clicked
          FROM ev GROUP BY dev ORDER BY viewed DESC;
    `);
    console.log('\n━━━ UP1 por DISPOSITIVO (view → clicou) ━━━');
    console.log('  dispositivo             viewed   ready   clicked   view→click');
    for (const r of devQ.rows) {
        const viewed = +r.viewed || 0, ready = +r.ready || 0, clicked = +r.clicked || 0;
        console.log(`  ${pad(r.dev,22)}  ${padl(viewed,6)}  ${padl(ready,6)}  ${padl(clicked,7)}   ${pct(clicked, viewed)}`);
    }

    console.log('\nLeitura:');
    console.log('  • view→ready baixo  => gente saindo na tela de loading (5s do up1).');
    console.log('  • ready→click baixo => viram o botão e não clicaram (oferta/UX).');
    console.log('  • clicou >> tentativas de cobrança (transactions UP1) => 1-clique caindo');
    console.log('    p/ checkout com formulário (sessão PerfectPay perdida) e abandono.');
    console.log('  • tentativas ~ clicou, mas aprov baixa => recusa de cartão.');

    await c.end();
    console.log('\nConcluído (nada alterado no banco).\n');
})().catch(e => { console.error('Erro:', e.message); process.exit(1); });
