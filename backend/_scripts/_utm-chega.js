'use strict';
// READ-ONLY. A restauracao de fonte (commit 6e8e03ef) so funciona se a PerfectPay
// devolver metadata.utm_source no postback. Ela devolve?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const p = (r) => { if (!r.length) return console.log('   (vazio)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,10) : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) O postback traz utm_source? (por dia, so aprovadas)');
    p(await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*)::int aprovadas,
               count(*) FILTER (WHERE nullif(body->'metadata'->>'utm_source','') IS NOT NULL)::int com_utm,
               count(*) FILTER (WHERE nullif(body->'metadata'->>'src','') IS NOT NULL)::int com_src,
               round(100.0*count(*) FILTER (WHERE nullif(body->'metadata'->>'utm_source','') IS NOT NULL)
                     /greatest(count(*),1),1) pct_utm
          FROM postback_logs
         WHERE body->>'sale_status_enum_key'='approved' AND created_at > now()-interval '10 days'
         GROUP BY 1 ORDER BY 1 DESC`));

    t('2) QUAIS utm_source chegam (7d) — e batem com o filtro do codigo?');
    console.log(`   O codigo so restaura se casar /^(email|blast|nudge|remarket|fb|main)/i\n`);
    p(await q(`
        SELECT COALESCE(nullif(body->'metadata'->>'utm_source',''),'(ausente)') utm_source, count(*)::int n
          FROM postback_logs
         WHERE body->>'sale_status_enum_key'='approved' AND created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 25`));

    t('3) E o campo src (afiliado PPA vs trafego proprio)?');
    p(await q(`
        SELECT COALESCE(nullif(body->'metadata'->>'src',''),'(ausente)') src, count(*)::int n
          FROM postback_logs
         WHERE body->>'sale_status_enum_key'='approved' AND created_at > now()-interval '7 days'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 25`));

    t('4) Que chaves existem dentro de metadata? (amostra real)');
    p(await q(`
        SELECT DISTINCT k chave, count(*) OVER (PARTITION BY k)::int n
          FROM postback_logs, jsonb_object_keys(COALESCE(body->'metadata','{}'::jsonb)) k
         WHERE created_at > now()-interval '3 days'
         ORDER BY 2 DESC LIMIT 30`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
