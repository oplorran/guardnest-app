'use strict';
// READ-ONLY. Confere o efeito da regra dupla antes de subir:
//  1) quanto a audiencia encolhe no modo rigoroso
//  2) como o ramp decide agora que adiamento != bounce definitivo
//  3) qual a fatia Microsoft da audiencia (deferral de dominio novo)
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(74) + '\n' + s + '\n' + '─'.repeat(74));

(async () => {
    t('1) AUDIÊNCIA: regra atual x regra rigorosa');
    for (const [lang, vars] of [['en', ['en', 'en-US', 'en-us', 'english', '']], ['es', ['es', 'es-ES', 'es-es', 'spanish', 'espanol']]]) {
        const r = await q(`
            WITH pool AS (SELECT DISTINCT lower(l.email) email FROM leads l
                           WHERE l.email IS NOT NULL AND l.email <> '' AND l.funnel_language = ANY($1::text[]))
            SELECT count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation v
                        WHERE v.email=p.email AND v.sendable))::int atual,
                   count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation v
                        WHERE v.email=p.email AND v.status='valid'))::int rigorosa
              FROM pool p
             WHERE NOT EXISTS (SELECT 1 FROM transactions t WHERE lower(t.email)=p.email AND t.status='approved')
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=p.email)`, [vars]);
        const x = r[0];
        console.log('   ' + lang + ':  atual=' + String(x.atual).padStart(7) +
            '   rigorosa=' + String(x.rigorosa).padStart(7) +
            '   deixa de fora ' + (x.atual - x.rigorosa));
    }

    t('2) RAMP: como cada domínio seria avaliado agora (janela de 2 dias)');
    const eng = await q(`
        SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') frm,
               count(*) FILTER (WHERE event_type IN ('email.sent','email.delivered'))::int sent,
               count(*) FILTER (WHERE event_type='email.opened')::int opened,
               count(*) FILTER (WHERE event_type='email.bounced')::int bounced,
               count(*) FILTER (WHERE event_type='email.bounced'
                    AND raw->'data'->'bounce'->>'type'='Permanent')::int hard
          FROM resend_events WHERE created_at >= now()-interval '2 days'
           AND raw->'data'->>'from' IS NOT NULL GROUP BY 1`);
    const doms = await q(`SELECT from_email, warmup_day FROM resend_blast_domains WHERE active`);
    const STEPS = '50,100,200,400,800,1500,2500,4000,6000,8000,10000'.split(',').map(Number);
    for (const d of doms) {
        const e = eng.find((x) => x.frm === d.from_email.toLowerCase()) || {};
        const sent = e.sent || 0;
        const abre = sent ? 100 * e.opened / sent : 0;
        const hard = sent ? 100 * (e.hard || 0) / sent : 0;
        const soft = sent ? 100 * ((e.bounced || 0) - (e.hard || 0)) / sent : 0;
        let dia = d.warmup_day, razao;
        if (sent < 30) razao = 'sinal fraco — mantém';
        else if (hard >= 8 && dia > 0) { dia = 0; razao = 'bounce definitivo ' + hard.toFixed(1) + '% — piso'; }
        else if (hard >= 4) { if (dia > 0) dia--; razao = 'bounce definitivo ' + hard.toFixed(1) + '% — recua'; }
        else if (soft >= 10) razao = 'adiamento ' + soft.toFixed(1) + '% — MANTÉM (antes: caía pro piso)';
        else if (abre < 2 && dia > 0) { dia = 0; razao = 'abertura ' + abre.toFixed(1) + '% — piso'; }
        else if (abre >= 15 && dia < STEPS.length - 1) { dia++; razao = 'abertura ' + abre.toFixed(1) + '% — SOBE'; }
        else razao = 'abertura ' + abre.toFixed(1) + '% — mantém';
        console.log('   ' + d.from_email.padEnd(24) + 'env=' + String(sent).padStart(5) +
            ' definitivo=' + hard.toFixed(1) + '% adiado=' + soft.toFixed(1) + '%');
        console.log('        dia ' + d.warmup_day + ' -> ' + dia + ' (teto ' + STEPS[dia] + ')   ' + razao);
    }

    t('3) FATIA MICROSOFT da audiência confirmada (quem mais adia domínio novo)');
    for (const r of await q(`
        WITH a AS (SELECT DISTINCT lower(l.email) email FROM leads l
                    WHERE l.email IS NOT NULL AND l.email <> ''
                      AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=lower(l.email))
                      AND EXISTS (SELECT 1 FROM email_validation v WHERE v.email=lower(l.email) AND v.status='valid'))
        SELECT CASE WHEN split_part(email,'@',2) ~ '(hotmail|outlook|live|msn)\\.' THEN 'Microsoft'
                    WHEN split_part(email,'@',2) LIKE 'gmail.%' THEN 'Gmail'
                    WHEN split_part(email,'@',2) ~ '(yahoo|ymail)\\.' THEN 'Yahoo'
                    ELSE 'outros' END grupo, count(*)::int n
          FROM a GROUP BY 1 ORDER BY 2 DESC`))
        console.log('   ' + r.grupo.padEnd(12) + String(r.n).padStart(7));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
