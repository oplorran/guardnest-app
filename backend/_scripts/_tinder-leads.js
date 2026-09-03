// Leitura: últimos leads do funil Tinder + cobertura de e-mail/etapas.
const p = require('../src/database');

(async () => {
    const r = await p.query(`
        SELECT ig_handle, phone_number, email, name, furthest_step, furthest_step_rank,
               profile_found, converted,
               to_char(created_at, 'DD/MM HH24:MI') AS criado,
               to_char(contact_captured_at, 'DD/MM HH24:MI') AS captura
          FROM tinder_spy_leads
         ORDER BY created_at DESC
         LIMIT 8
    `);
    console.table(r.rows);

    const t = await p.query(`
        SELECT count(*)::int total,
               count(email)::int com_email,
               count(*) FILTER (WHERE converted)::int convertidos,
               max(furthest_step_rank)::int etapa_max
          FROM tinder_spy_leads
    `);
    console.log('totais:', t.rows[0]);

    const e = await p.query(`
        SELECT category, status, count(*)::int n
          FROM email_dispatch_log
         WHERE category = 'tinder_recovery'
         GROUP BY 1, 2
    `);
    console.log('recuperacao enviada:', e.rows.length ? e.rows : '(nada ainda — TINDER_RECOVERY_AUTO desligado)');
    process.exit(0);
})().catch((err) => { console.error('ERRO:', err.message); process.exit(1); });
