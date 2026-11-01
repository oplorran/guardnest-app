'use strict';
// READ-ONLY. Por que o agenciagram esta com 22% de bounce e o myperfil com 0,5%?
// Se for a lista (e nao o dominio), comprar dominio novo nao resolve nada.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('DOMÍNIOS no pool de marketing (o transacional nao entra aqui)');
    for (const d of await q(`SELECT from_email, from_name, active, warmup_day FROM resend_blast_domains ORDER BY added_at`))
        console.log('   ' + d.from_email.padEnd(28) + 'dia=' + d.warmup_day + '  ativo=' + d.active + '  nome=' + d.from_name);

    t('EVENTOS por domínio (7 dias) — entrega, abertura, bounce');
    const e = await q(`
        SELECT substring(lower(raw->'data'->>'from') from '([a-z0-9._%+-]+@[a-z0-9.-]+)') frm,
               count(*) FILTER (WHERE event_type IN ('email.sent','email.delivered'))::int env,
               count(*) FILTER (WHERE event_type='email.opened')::int ab,
               count(*) FILTER (WHERE event_type='email.bounced')::int bo,
               count(*) FILTER (WHERE event_type='email.complained')::int rec
          FROM resend_events
         WHERE created_at > now()-interval '7 days' AND raw->'data'->>'from' IS NOT NULL
         GROUP BY 1 ORDER BY 2 DESC`);
    for (const x of e) {
        console.log('   ' + String(x.frm).padEnd(28) + 'env=' + String(x.env).padStart(5) +
            '  abriu=' + String(x.ab).padStart(4) + '  bounce=' + String(x.bo).padStart(4) +
            ' (' + (x.env ? (100 * x.bo / x.env).toFixed(1) : '0') + '%)  reclam=' + x.rec);
    }

    t('OS BOUNCES do agenciagram — que tipo e de que lista');
    const b = await q(`
        SELECT raw->'data'->>'bounce_type' tipo,
               coalesce(raw->'data'->>'bounce_subtype', '-') sub, count(*)::int n
          FROM resend_events
         WHERE event_type='email.bounced' AND created_at > now()-interval '14 days'
           AND lower(raw->'data'->>'from') LIKE '%agenciagram%'
         GROUP BY 1,2 ORDER BY 3 DESC`);
    if (!b.length) console.log('   (sem detalhe de tipo nos eventos)');
    for (const x of b) console.log('   ' + String(x.tipo).padEnd(16) + String(x.sub).padEnd(24) + x.n);

    t('IDADE do e-mail que deu bounce vs o que foi entregue');
    const a = await q(`
        WITH ev AS (
          SELECT lower(raw->'data'->'to'->>0) email, event_type,
                 lower(raw->'data'->>'from') frm
            FROM resend_events WHERE created_at > now()-interval '14 days'
        )
        SELECT ev.event_type, count(*)::int n,
               round(avg(extract(epoch from now()-l.created_at)/86400)::numeric,0) idade_media_dias
          FROM ev LEFT JOIN leads l ON lower(l.email)=ev.email
         WHERE ev.event_type IN ('email.bounced','email.delivered') AND ev.frm LIKE '%agenciagram%'
         GROUP BY 1 ORDER BY 1`);
    for (const x of a) console.log('   ' + x.event_type.padEnd(20) + 'n=' + String(x.n).padStart(5) +
        '   idade media do lead: ' + (x.idade_media_dias ?? '?') + ' dias');

    t('Esses e-mails já tinham dado bounce ANTES (no AC ou no Resend)?');
    const s = await q(`
        WITH bo AS (
          SELECT DISTINCT lower(raw->'data'->'to'->>0) email FROM resend_events
           WHERE event_type='email.bounced' AND created_at > now()-interval '14 days'
             AND lower(raw->'data'->>'from') LIKE '%agenciagram%'
        )
        SELECT count(*)::int total,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=bo.email))::int ja_suprimido
          FROM bo`);
    console.log('   ' + s[0].total + ' endereços deram bounce; ' + s[0].ja_suprimido + ' já estavam na lista de supressão');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
