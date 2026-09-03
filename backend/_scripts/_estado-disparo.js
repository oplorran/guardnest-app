'use strict';
// READ-ONLY. Estado do disparo AGORA + dimensiona a audiencia de uma sequencia
// NOVA (categoria inedita) pro lancamento Insta v2. Usa DATABASE_URL externo:
//   export DATABASE_URL="$(node _scripts/_db-ext.js --url)"
const { Pool } = require('pg');
const TZ = process.env.APP_TZ || 'America/Sao_Paulo';
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    statement_timeout: 120000,
});
const q = async (sql, p = []) => (await pool.query(sql, p)).rows;
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));

(async () => {
    t('1) TETO DIARIO — onde o auto-ramp parou');
    for (const r of await q(
        `SELECT key, value FROM app_settings WHERE key LIKE 'blast_%' ORDER BY key`
    ).catch(() => [])) {
        console.log('   ' + r.key.padEnd(24) + (r.value || '').slice(0, 160));
    }

    t('2) VOLUME POR CATEGORIA — quem esta disparando de fato');
    for (const r of await q(`
        SELECT category,
               count(*) FILTER (WHERE sent_at > now() - interval '24 hours')::int d1,
               count(*)::int d7,
               max(sent_at) ultimo
          FROM email_dispatch_log
         WHERE status = 'sent' AND sent_at > now() - interval '7 days'
         GROUP BY 1 ORDER BY d7 DESC`)) {
        console.log('   ' + r.category.padEnd(26) + '24h=' + String(r.d1).padStart(6) +
            '   7d=' + String(r.d7).padStart(7) + '   ultimo=' +
            new Date(r.ultimo).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16));
    }

    t('3) INSTA V2 — audiencia de uma categoria NOVA (nada no log ainda)');
    console.log('   Filtros aplicados: exclui comprador Gram Detect, global_blocks e');
    console.log('   e-mail marcado nao-enviavel. "devolvidos" = na lista de despriorizacao.\n');
    for (const r of await q(`
        WITH aud AS (
            SELECT LOWER(l.email) AS email,
                   CASE WHEN l.funnel_language IN ('en','ingles','english','mtz-en')
                        THEN 'en' ELSE 'es' END AS lang
              FROM leads l
             WHERE l.email IS NOT NULL AND l.email <> ''
               AND l.funnel_language IN ('en','ingles','english','mtz-en',
                                         'es','espanhol','spanish','mtz-es')
             GROUP BY 1, 2
        ), insta_buyers AS (
            SELECT DISTINCT LOWER(email) AS email FROM transactions
             WHERE status = 'approved' AND email IS NOT NULL AND email <> ''
               AND (product ILIKE '%gram detect%' OR product ILIKE '%gram esp%')
               AND NOT (product ILIKE '%credit%' OR product ILIKE '%crédit%'
                        OR product ILIKE '%crédito%' OR product ILIKE '%crediti%')
        ), v1 AS (
            SELECT DISTINCT LOWER(email) AS email FROM email_dispatch_log
             WHERE category = 'blast_insta_v1' AND status = 'sent'
        )
        SELECT a.lang,
               count(*)::int elegiveis,
               count(*) FILTER (WHERE v.email IS NULL)::int nunca_viu_insta,
               count(*) FILTER (WHERE v.email IS NOT NULL)::int ja_viu_insta,
               count(*) FILTER (WHERE dv.email IS NOT NULL)::int devolvidos
          FROM aud a
          LEFT JOIN insta_buyers ib ON ib.email = a.email
          LEFT JOIN v1 v ON v.email = a.email
          LEFT JOIN resend_suppressions_devolvidos dv ON dv.email = a.email
         WHERE ib.email IS NULL
           AND NOT EXISTS (SELECT 1 FROM global_blocks gb
                            WHERE gb.active = true AND LOWER(gb.email) = a.email)
           AND NOT EXISTS (SELECT 1 FROM email_validation ev
                            WHERE ev.email = a.email AND ev.sendable = false)
         GROUP BY 1 ORDER BY 1`)) {
        console.log('   ' + r.lang + '   elegiveis=' + String(r.elegiveis).padStart(7) +
            '   nunca viu insta=' + String(r.nunca_viu_insta).padStart(7) +
            '   ja viu=' + String(r.ja_viu_insta).padStart(7) +
            '   devolvidos=' + String(r.devolvidos).padStart(6));
    }

    t('4) LISTA DE DEVOLVIDOS — tamanho e peso na base');
    const d = await q(`SELECT count(*)::int n FROM resend_suppressions_devolvidos`).catch(() => null);
    if (d) console.log('   devolvidos catalogados: ' + d[0].n);
    const b = await q(`SELECT count(*)::int n FROM global_blocks WHERE active = true`);
    console.log('   global_blocks ativos:   ' + b[0].n);

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
