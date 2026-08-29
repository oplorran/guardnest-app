/**
 * Converte TODAS as colunas `timestamp without time zone` (UTC naïve) do schema
 * public para `timestamptz`, rotulando os valores existentes como UTC.
 *
 * Por que é seguro: a sessão do banco é UTC e todas essas colunas foram gravadas
 * com NOW() (ou intervalos sobre NOW()), então o valor naïve JÁ é o horário UTC.
 * `USING col AT TIME ZONE 'UTC'` diz ao Postgres exatamente isso — nenhum
 * instante muda, só passam a carregar o fuso. A partir daí, qualquer
 * `col AT TIME ZONE 'America/Sao_Paulo'` no painel dá o horário de Brasília certo.
 *
 * Idempotente: só age em colunas que ainda estão sem fuso.
 * Env: DATABASE_URL, NODE_ENV=production
 */
const p = require('../src/database');

(async () => {
  const { rows } = await p.query(`
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public'
      AND t.table_type = 'BASE TABLE'
      AND c.data_type = 'timestamp without time zone'
    ORDER BY c.table_name, c.column_name`);

  console.log(`Colunas a converter: ${rows.length}`);
  if (rows.length === 0) { console.log('Nada a fazer.'); await p.end(); return; }

  const client = await p.connect();
  try {
    await client.query('BEGIN');
    for (const r of rows) {
      const sql = `ALTER TABLE "${r.table_name}" ALTER COLUMN "${r.column_name}" TYPE timestamptz USING "${r.column_name}" AT TIME ZONE 'UTC'`;
      await client.query(sql);
      console.log(`  ok: ${r.table_name}.${r.column_name}`);
    }
    await client.query('COMMIT');
    console.log('\nCOMMIT ok.');
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('ROLLBACK:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
  }

  // Verificação: contagem "hoje" pelo padrão do painel deve casar agora.
  const chk = await p.query(`
    SELECT
      (SELECT count(*)::int FROM email_dispatch_log
        WHERE category='blast_resend' AND status='sent'
          AND (sent_at AT TIME ZONE 'America/Sao_Paulo')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS panel_style_today,
      (SELECT count(*)::int FROM email_dispatch_log
        WHERE category='blast_resend' AND status='sent') AS total_blast_resend`);
  console.log('\nVerificação:', JSON.stringify(chk.rows[0]));
  await p.end();
})().catch(e => { console.error(e); process.exit(1); });
