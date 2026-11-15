// Créditos retroativos de boas-vindas: 90 créditos pra quem criou conta desde
// 2026-11-06, NUNCA recebeu welcome credits (welcome_credited_at IS NULL),
// e NUNCA rodou análise (0 rows em zapspy_analyses).
//
// Uso: NODE_ENV=production node _scripts/welcome_retroactive.js
//   --dry-run   (default) só conta, não altera nada
//   --execute   aplica os créditos de verdade
'use strict';
const { Client } = require('pg');

const DELTA = 90;
const REASON = 'welcome_retroactive';
const CUTOFF = '2026-11-06';
const DRY = !process.argv.includes('--execute');

const FIND_SQL = `
  SELECT u.id, u.email, u.credits
    FROM zapspy_users u
   WHERE u.created_at >= $1::date
     AND u.welcome_credited_at IS NULL
     AND NOT EXISTS (
       SELECT 1 FROM zapspy_analyses a WHERE lower(a.email) = lower(u.email)
     )
   ORDER BY u.created_at
`;

(async () => {
  const c = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const { rows } = await c.query(FIND_SQL, [CUTOFF]);
  console.log(`\n=== Candidatos: ${rows.length} contas (desde ${CUTOFF}, sem welcome, sem análise) ===\n`);

  if (!rows.length) {
    console.log('Nenhum usuário elegível. Nada a fazer.');
    await c.end();
    return;
  }

  if (DRY) {
    console.log('*** DRY-RUN — nenhuma alteração será feita. Use --execute pra aplicar. ***\n');
    for (const r of rows.slice(0, 15)) {
      console.log(`  ${r.email}  saldo=${r.credits}  → seria ${Number(r.credits) + DELTA}`);
    }
    if (rows.length > 15) console.log(`  ... e mais ${rows.length - 15} contas`);
    console.log(`\nTotal: ${rows.length} receberiam +${DELTA} créditos (reason='${REASON}')`);
    await c.end();
    return;
  }

  console.log(`*** EXECUTANDO — creditando ${DELTA} créditos para ${rows.length} contas ***\n`);
  let ok = 0;
  let fail = 0;

  for (const r of rows) {
    try {
      await c.query('BEGIN');

      const upd = await c.query(
        `UPDATE zapspy_users
            SET credits = credits + $1,
                welcome_credited_at = now()
          WHERE id = $2
      RETURNING credits`,
        [DELTA, r.id],
      );

      if (!upd.rows.length) {
        await c.query('ROLLBACK');
        fail++;
        continue;
      }

      const balanceAfter = Number(upd.rows[0].credits);

      await c.query(
        `INSERT INTO zapspy_credit_ledger
           (user_id, email, delta, balance_after, reason, ref)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [String(r.id), r.email, DELTA, balanceAfter, REASON, `welcome_retro_${r.id}`],
      );

      await c.query('COMMIT');
      ok++;
      if (ok <= 10 || ok % 50 === 0) {
        console.log(`  [${ok}] ${r.email}  ${r.credits} → ${balanceAfter}`);
      }
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      fail++;
      console.error(`  ERRO ${r.email}: ${e.message}`);
    }
  }

  console.log(`\n=== Resultado ===`);
  console.log(`  Creditados com sucesso: ${ok}`);
  console.log(`  Falhas: ${fail}`);
  console.log(`  Total processado: ${rows.length}`);

  await c.end();
})().catch((e) => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
