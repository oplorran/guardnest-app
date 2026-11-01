'use strict';
// READ-ONLY. O piloto automatico de validacao esta rodando? Em que ritmo?
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nVALIDAÇÕES por dia (o piloto automático em ação)\n');
    for (const r of await q(`
        SELECT checked_at::date dia, count(*)::int n,
               count(*) FILTER (WHERE sendable)::int ok
          FROM email_validation GROUP BY 1 ORDER BY 1 DESC LIMIT 12`)) {
        const barra = '█'.repeat(Math.min(40, Math.round(r.n / 500)));
        console.log('   ' + r.dia.toISOString().slice(0, 10) + '  ' + String(r.n).padStart(6) +
            '  (enviáveis ' + String(r.ok).padStart(6) + ')  ' + barra);
    }

    const h = await q(`SELECT count(*)::int n FROM email_validation
                        WHERE checked_at > now()-interval '2 hours'`);
    console.log('\n   validados nas últimas 2h: ' + h[0].n);

    const falta = await q(`
        SELECT count(*)::int n FROM (
            SELECT DISTINCT lower(l.email) email FROM leads l
             WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=lower(l.email))
               AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=lower(l.email))) x`);
    console.log('   ainda faltam validar: ' + falta[0].n);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
