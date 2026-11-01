'use strict';
// READ-ONLY. O site esta inacessivel da MINHA rede. Os compradores continuam
// comprando? Se houver venda nos ultimos minutos, o funil esta servindo.
const { Pool } = require('pg');
const TZ = 'America/Sao_Paulo';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => { if (!r.length) return console.log('   (nada)'); if (r[0].ERRO) return console.log('   ERRO: ' + r[0].ERRO);
    r.forEach(x => console.log('   ' + Object.entries(x).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString().slice(0,19).replace('T',' ') : String(v ?? '-'))).join('  '))); };

(async () => {
    t('1) PULSO — postbacks recebidos por hora (ultimas 6h)');
    p(await q(`
        SELECT to_char(created_at AT TIME ZONE $1,'HH24:00') hora,
               count(*)::int postbacks,
               count(*) FILTER (WHERE body->>'sale_status_enum_key'='approved')::int aprovadas
          FROM postback_logs WHERE created_at > now()-interval '6 hours'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]));

    t('2) A ULTIMA venda aprovada foi quando?');
    p(await q(`
        SELECT max(created_at AT TIME ZONE $1) ultima_aprovada,
               round(extract(epoch FROM (now()-max(created_at)))/60) minutos_atras
          FROM postback_logs WHERE body->>'sale_status_enum_key'='approved'`, [TZ]));

    t('3) LEADS novos entrando (o funil esta recebendo trafego?)');
    p(await q(`
        SELECT to_char(created_at AT TIME ZONE $1,'HH24:00') hora, count(*)::int leads
          FROM leads WHERE created_at > now()-interval '6 hours'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]));

    t('4) CONTAS criadas no console nas ultimas horas');
    p(await q(`
        SELECT to_char(created_at AT TIME ZONE $1,'HH24:00') hora, count(*)::int contas
          FROM zapspy_users WHERE created_at > now()-interval '6 hours'
         GROUP BY 1 ORDER BY 1 DESC`, [TZ]));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
