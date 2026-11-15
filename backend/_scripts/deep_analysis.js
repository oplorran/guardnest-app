// Análise profunda de oportunidades — somente leitura.
// Uso: NODE_ENV=production node _scripts/deep_analysis.js
'use strict';
const { Client } = require('pg');

(async () => {
  const c = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();
  const q = async (label, sql, params = []) => {
    try {
      const r = await c.query(sql, params);
      console.log(`\n====== ${label} ======`);
      if (!r.rows.length) { console.log('  (vazio)'); return r.rows; }
      const keys = Object.keys(r.rows[0]);
      const widths = keys.map((k) => Math.max(k.length, ...r.rows.map((row) => String(row[k] ?? '').length)));
      console.log('  ' + keys.map((k, i) => k.padEnd(widths[i])).join('  '));
      console.log('  ' + widths.map((w) => '-'.repeat(w)).join('  '));
      for (const row of r.rows) {
        console.log('  ' + keys.map((k, i) => String(row[k] ?? '').padEnd(widths[i])).join('  '));
      }
      return r.rows;
    } catch (e) {
      console.log(`\n====== ${label} ======`);
      console.log(`  ERRO: ${e.message}`);
      return [];
    }
  };

  // 1) Check-in diário acumulando sem gastar (saldo > 50, 0 análises 3d)
  await q('1a) Usuários com daily bonus acumulando SEM gastar',
    `SELECT count(*) AS total
       FROM zapspy_users u
      WHERE EXISTS (
        SELECT 1 FROM zapspy_credit_ledger l
         WHERE l.user_id = u.id::text AND l.reason = 'daily'
           AND l.created_at > now() - interval '3 days'
      )
      AND u.credits > 50
      AND NOT EXISTS (
        SELECT 1 FROM zapspy_analyses a
         WHERE lower(a.email) = lower(u.email)
           AND a.created_at > now() - interval '3 days'
      )`);

  await q('1b) Distribuição de saldo desses acumuladores',
    `WITH acc AS (
      SELECT u.id, u.credits
        FROM zapspy_users u
       WHERE EXISTS (
         SELECT 1 FROM zapspy_credit_ledger l
          WHERE l.user_id = u.id::text AND l.reason = 'daily'
            AND l.created_at > now() - interval '3 days'
       )
       AND u.credits > 50
       AND NOT EXISTS (
         SELECT 1 FROM zapspy_analyses a
          WHERE lower(a.email) = lower(u.email)
            AND a.created_at > now() - interval '3 days'
       )
    )
    SELECT
      count(*) FILTER (WHERE credits BETWEEN 51 AND 100) AS "51-100",
      count(*) FILTER (WHERE credits BETWEEN 101 AND 200) AS "101-200",
      count(*) FILTER (WHERE credits BETWEEN 201 AND 500) AS "201-500",
      count(*) FILTER (WHERE credits > 500) AS "500+"
    FROM acc`);

  // 2) Completaram análise mas NUNCA desbloquearam serviço extra
  await q('2) Fizeram análise mas NUNCA desbloquearam serviço extra',
    `SELECT count(*) AS total
       FROM zapspy_users u
      WHERE EXISTS (
        SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email)
      )
      AND NOT EXISTS (
        SELECT 1 FROM zapspy_credit_ledger l
         WHERE l.user_id = u.id::text
           AND l.reason IN ('service', 'unlock')
           AND l.delta < 0
      )`);

  await q('2b) Total que fizeram análise (referência)',
    `SELECT count(*) AS total
       FROM zapspy_users u
      WHERE EXISTS (
        SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email)
      )`);

  // 3) Taxa de recompra
  await q('3a) Recompra: compradores únicos vs recompradores',
    `SELECT
      count(*) AS compradores_unicos,
      count(*) FILTER (WHERE n >= 2) AS recompradores_2plus,
      count(*) FILTER (WHERE n >= 3) AS recompradores_3plus,
      ROUND(100.0 * count(*) FILTER (WHERE n >= 2) / NULLIF(count(*), 0), 1) AS taxa_recompra_pct
    FROM (
      SELECT lower(email), count(*) AS n
        FROM zapspy_recharges WHERE status = 'approved'
       GROUP BY lower(email)
    ) t`);

  await q('3b) Ticket médio da 2ª compra',
    `WITH ordered AS (
      SELECT lower(email) AS em, amount_cents,
             ROW_NUMBER() OVER (PARTITION BY lower(email) ORDER BY created_at) AS rn
        FROM zapspy_recharges WHERE status = 'approved'
    )
    SELECT
      ROUND(AVG(amount_cents) / 100.0, 2) AS ticket_medio_2a_usd,
      ROUND(MIN(amount_cents) / 100.0, 2) AS min_usd,
      ROUND(MAX(amount_cents) / 100.0, 2) AS max_usd,
      count(*) AS n_2a_compras
    FROM ordered WHERE rn = 2`);

  await q('3c) Ticket médio por compra #',
    `WITH ordered AS (
      SELECT lower(email) AS em, amount_cents,
             ROW_NUMBER() OVER (PARTITION BY lower(email) ORDER BY created_at) AS rn
        FROM zapspy_recharges WHERE status = 'approved'
    )
    SELECT rn AS compra_num,
           count(*) AS n,
           ROUND(AVG(amount_cents) / 100.0, 2) AS ticket_medio_usd
      FROM ordered
     WHERE rn <= 5
     GROUP BY rn ORDER BY rn`);

  // 4) Serviço mais desbloqueado e limit_hits
  await q('4a) Serviços mais desbloqueados (por créditos gastos)',
    `SELECT service, count(*) AS desbloqueios,
            ROUND(-SUM(delta)) AS creditos_gastos
       FROM zapspy_credit_ledger
      WHERE delta < 0 AND service IS NOT NULL
      GROUP BY service
      ORDER BY desbloqueios DESC
      LIMIT 15`);

  // limit_hits: tentou mas não tinha crédito
  await q('4b) Limit hits (tentou desbloquear sem crédito)',
    `SELECT
      CASE
        WHEN column_name IS NOT NULL THEN 'tabela zapspy_limit_hits existe'
        ELSE 'não'
      END AS status
    FROM information_schema.columns
    WHERE table_name = 'zapspy_limit_hits' AND table_schema = 'public'
    LIMIT 1`);

  // Tenta verificar se há um log de limit hits em outro lugar
  await q('4c) Eventos de crédito insuficiente (ledger service com balance_after < custo)',
    `SELECT service, count(*) AS tentativas_sem_saldo
       FROM zapspy_credit_ledger
      WHERE reason = 'insufficient'
      GROUP BY service ORDER BY tentativas_sem_saldo DESC
      LIMIT 10`);

  // Alternativa: buscar em outras tabelas possíveis
  await q('4d) Tabelas com "limit" ou "hit" no nome',
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND (table_name ILIKE '%limit%' OR table_name ILIKE '%hit%')
      ORDER BY table_name`);

  // Se houver um log de eventos no frontend
  await q('4e) Serviço desbloqueado vs falha (via zapspy_service_unlocks se existir)',
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name LIKE 'zapspy_service%'
      ORDER BY table_name, ordinal_position`);

  // 5) Tempo médio de sessão: recarregadores vs não
  await q('5a) Sessão média (segundos): quem recarregou vs quem não',
    `SELECT
      CASE WHEN EXISTS (
        SELECT 1 FROM zapspy_recharges r
         WHERE lower(r.email) = lower(u.email) AND r.status = 'approved'
      ) THEN 'recarregou' ELSE 'nao_recarregou' END AS grupo,
      count(*) AS usuarios,
      ROUND(AVG(coalesce(u.total_active_seconds, 0))) AS media_segundos,
      ROUND(AVG(coalesce(u.total_active_seconds, 0)) / 60.0, 1) AS media_minutos,
      ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY coalesce(u.total_active_seconds, 0))) AS mediana_seg
    FROM zapspy_users u
    WHERE u.total_active_seconds > 0
    GROUP BY 1
    ORDER BY 1`);

  await q('5b) Distribuição de sessão dos que recarregaram',
    `WITH rech AS (
      SELECT u.id, u.total_active_seconds AS s
        FROM zapspy_users u
       WHERE EXISTS (
         SELECT 1 FROM zapspy_recharges r
          WHERE lower(r.email) = lower(u.email) AND r.status = 'approved'
       ) AND u.total_active_seconds > 0
    )
    SELECT
      count(*) FILTER (WHERE s < 60) AS "<1min",
      count(*) FILTER (WHERE s BETWEEN 60 AND 300) AS "1-5min",
      count(*) FILTER (WHERE s BETWEEN 301 AND 900) AS "5-15min",
      count(*) FILTER (WHERE s > 900) AS ">15min"
    FROM rech`);

  // Bônus: métricas gerais
  await q('EXTRA) Resumo geral do banco',
    `SELECT
      (SELECT count(*) FROM zapspy_users) AS total_users,
      (SELECT count(*) FROM zapspy_users WHERE welcome_credited_at IS NOT NULL) AS welcome_credited,
      (SELECT count(*) FROM zapspy_analyses) AS total_analyses,
      (SELECT count(DISTINCT lower(email)) FROM zapspy_analyses) AS users_with_analyses,
      (SELECT count(*) FROM zapspy_recharges WHERE status='approved') AS recharges_approved,
      (SELECT count(DISTINCT lower(email)) FROM zapspy_recharges WHERE status='approved') AS unique_rechargers,
      (SELECT COALESCE(SUM(amount_cents),0)/100.0 FROM zapspy_recharges WHERE status='approved') AS total_revenue_usd`);

  await c.end();
  console.log('\n=== Análise completa ===');
})().catch((e) => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
