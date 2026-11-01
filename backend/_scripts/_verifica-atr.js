'use strict';
// READ-ONLY. O fix de atribuicao (55c11339, live 21:08 UTC) etiqueta vendas com
// utm_source 'ActiveCampaign' / 'ac_blast_*' como email? Compara antes/depois.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
(async () => {
    const c = await p.connect();
    await c.query(`SET statement_timeout='60s'`);
    const r = await c.query(`
        WITH pb AS (
          SELECT lower(body->'customer'->>'email') em,
                 body->'metadata'->>'utm_source' us,
                 created_at
            FROM postback_logs
           WHERE created_at > now() - interval '6 hours'
             AND body->>'sale_status_enum_key' = 'approved'
             AND (body->'metadata'->>'utm_source') ~* '^(activecampaign|ac_blast)'
        )
        SELECT pb.created_at, pb.us, t.funnel_source,
               CASE WHEN pb.created_at > '2026-09-02 21:08+00' THEN 'DEPOIS do deploy' ELSE 'antes' END fase
          FROM pb LEFT JOIN transactions t ON lower(t.email)=pb.em AND t.created_at > now() - interval '6 hours'
         ORDER BY pb.created_at`);
    const d = await c.query(`
        SELECT COALESCE(nullif(body->'metadata'->>'utm_source',''),'(ausente)') us,
               count(*) FILTER (WHERE created_at > '2026-09-02 21:08+00')::int depois_deploy,
               count(*)::int ult_48h
          FROM postback_logs
         WHERE created_at > now() - interval '48 hours' AND body->>'sale_status_enum_key'='approved'
         GROUP BY 1 ORDER BY 3 DESC LIMIT 12`);
    console.log('utm_source das aprovadas (48h | depois do deploy):');
    d.rows.forEach(x => console.log(`  ${String(x.us).padEnd(28)} ${String(x.ult_48h).padStart(5)} | ${x.depois_deploy}`));
    console.log(`\nvendas com utm AC nas ultimas 6h: ${r.rows.length}`);
    r.rows.forEach(x => console.log(`  ${x.created_at.toISOString().slice(11, 16)}Z  ${x.fase.padEnd(16)}  utm=${String(x.us).padEnd(22)} funnel_source=${x.funnel_source}`));
    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });

