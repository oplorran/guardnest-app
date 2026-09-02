'use strict';
// READ-ONLY. Estrutura do postback e o que ele diz sobre recusa de recarga.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n=== ' + s + ' ===');
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 110)}`).join('  ')));

(async () => {
    t('chaves do body (7d)');
    p(await q(`SELECT jsonb_object_keys(body) k, count(*)::int n
                 FROM postback_logs WHERE created_at > now()-interval '7 days'
                GROUP BY 1 ORDER BY 2 DESC LIMIT 40`));

    t('um body de exemplo (recortado)');
    p(await q(`SELECT left(body::text, 1200) amostra FROM postback_logs
                WHERE created_at > now()-interval '2 days' ORDER BY id DESC LIMIT 1`));

    t('status de venda no postback (7d)');
    p(await q(`SELECT COALESCE(body->>'sale_status_detail', body->>'sale_status_enum_key',
                               body->>'status', '(sem campo)') st, count(*)::int n
                 FROM postback_logs WHERE created_at > now()-interval '7 days'
                GROUP BY 1 ORDER BY 2 DESC LIMIT 25`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
