'use strict';
// READ-ONLY. Confirma que a queima parou: supressoes por ac_unsubscribe por
// HORA. Antes do conserto a media era ~375/h (9 mil/dia).
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    console.log('\nSUPRESSÕES por ac_unsubscribe, por hora (últimas 12h)\n');
    for (const r of await q(`
        SELECT to_char(date_trunc('hour', created_at AT TIME ZONE 'America/Sao_Paulo'),'DD/MM HH24:00') h,
               count(*)::int n
          FROM resend_suppressions
         WHERE reason='ac_unsubscribe' AND created_at > now()-interval '12 hours'
         GROUP BY 1 ORDER BY 1 DESC`)) {
        const barra = '█'.repeat(Math.min(40, Math.round(r.n / 15)));
        console.log('   ' + r.h + '  ' + String(r.n).padStart(5) + '  ' + barra);
    }

    const m = await q(`
        SELECT count(*)::int n FROM resend_suppressions
         WHERE reason='ac_unsubscribe' AND created_at > now()-interval '15 minutes'`);
    console.log('\n   nos últimos 15 minutos: ' + m[0].n + ' (esperado depois do conserto: perto de 0)');

    const s = await q(`SELECT count(*)::int n FROM ac_self_release`).catch(() => [{ n: -1 }]);
    console.log('   marcas de "faxina nossa" registradas: ' + s[0].n +
        (s[0].n > 0 ? '  <- o conserto está rodando' : '  <- ainda não rodou (deploy ou sem disparo no momento)'));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
