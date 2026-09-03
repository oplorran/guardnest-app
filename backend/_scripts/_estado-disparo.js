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

    t('5) QUAL MOTOR PAGA MELHOR O E-MAIL — todos disputam o MESMO teto');
    console.log('   Venda atribuida = compra do mesmo e-mail em ate 3 dias do envio.');
    console.log('   Exclui as linhas da reconstrucao (sent_at falso 27/ago).\n');
    const VAL = `coalesce(nullif(regexp_replace(x.value,'[^0-9.]','','g'),'')::numeric,0)`;
    for (const r of await q(`
        SELECT d.category,
               count(DISTINCT d.email)::int receberam,
               count(DISTINCT x.email)::int compraram,
               round(sum(${VAL}))::int receita
          FROM email_dispatch_log d
          LEFT JOIN transactions x
                 ON lower(x.email) = d.email
                AND lower(x.status) IN ('approved','paid','completed')
                AND x.created_at BETWEEN d.sent_at AND d.sent_at + interval '3 days'
         WHERE d.status = 'sent'
           AND d.category LIKE 'blast%'
           AND coalesce(d.batch_id,'') NOT LIKE 'reconstruido-ac-%'
           AND d.sent_at > now() - interval '60 days'
         GROUP BY 1 HAVING count(DISTINCT d.email) > 500
         ORDER BY 4 DESC NULLS LAST`)) {
        const pct = r.receberam ? (100 * r.compraram / r.receberam).toFixed(3) : '0';
        const rpm = r.receberam ? (1000 * r.receita / r.receberam).toFixed(2) : '0';
        console.log('   ' + r.category.padEnd(26) + 'receberam=' + String(r.receberam).padStart(7) +
            '  compraram=' + String(r.compraram).padStart(4) + ' (' + pct + '%)' +
            '  receita=US$' + String(r.receita).padStart(6) + '  US$/1k enviados=' + rpm);
    }

    t('6) A/B DE ASSUNTO NA V4 (#1) — comparacao JUSTA');
    console.log('   O bloco 5 compara mal: a v4 inteira soma 6 toques em 60d contra a');
    console.log('   variante B que so existe no #1 e ha poucos dias. Aqui e a mesma regra');
    console.log('   do endpoint /blast4/ab-subject: so email_num=1, so a janela desde o');
    console.log('   1o envio da B, receita em 7 dias por pessoa.\n');
    for (const r of await q(`
        WITH launch AS (
            SELECT min(sent_at) AS since FROM email_dispatch_log
             WHERE category = 'blast_recovery_v4_sb' AND status = 'sent'
        ), s AS (
            SELECT d.category, lower(d.email) AS email, min(d.sent_at) AS t
              FROM email_dispatch_log d, launch
             WHERE d.email_num = 1 AND d.status = 'sent'
               AND d.category IN ('blast_recovery_v4', 'blast_recovery_v4_sb')
               AND d.sent_at >= COALESCE(launch.since, now())
             GROUP BY 1, 2
        )
        SELECT s.category,
               count(*)::int enviados,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM transactions tx
                    WHERE lower(tx.email) = s.email
                      AND lower(tx.status) IN ('approved','paid','completed')
                      AND tx.created_at BETWEEN s.t AND s.t + interval '7 days'))::int compraram,
               round(coalesce(sum((
                   SELECT coalesce(sum(coalesce(nullif(regexp_replace(tx.value,'[^0-9.]','','g'),'')::numeric,0)),0)
                     FROM transactions tx
                    WHERE lower(tx.email) = s.email
                      AND lower(tx.status) IN ('approved','paid','completed')
                      AND tx.created_at BETWEEN s.t AND s.t + interval '7 days')),0))::int receita
          FROM s GROUP BY 1 ORDER BY 1`)) {
        const conv = r.enviados ? (100 * r.compraram / r.enviados).toFixed(3) : '0';
        const rpm = r.enviados ? (1000 * r.receita / r.enviados).toFixed(2) : '0';
        console.log('   ' + r.category.padEnd(24) + 'enviados=' + String(r.enviados).padStart(6) +
            '  compraram=' + String(r.compraram).padStart(4) + ' (' + conv + '%)' +
            '  receita=US$' + String(r.receita).padStart(6) + '  US$/1k=' + rpm);
    }
    const sb = await q(
        `SELECT min(sent_at) AS since FROM email_dispatch_log
          WHERE category='blast_recovery_v4_sb' AND status='sent'`);
    if (sb[0]?.since) console.log('\n   variante B no ar desde: ' +
        new Date(sb[0].since).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
