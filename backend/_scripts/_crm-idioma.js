'use strict';
// READ-ONLY. Idioma gravado nos tickets vs idioma real do funil.
const { Pool } = require('pg');
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
(async () => {
    const c = await p.connect(); await c.query(`SET statement_timeout='60s'`);
    console.log('tickets por origem x idioma gravado');
    console.table((await c.query(`SELECT source, COALESCE(language,'(nulo)') language, count(*)::int n FROM zapspy_tickets GROUP BY 1,2 ORDER BY 1,3 DESC`)).rows);
    console.log('refund_requests.funnel_language (30d)');
    console.table((await c.query(`SELECT COALESCE(funnel_language,'(nulo)') fl, count(*)::int n FROM refund_requests WHERE source='form' AND created_at>now()-interval '30 days' GROUP BY 1 ORDER BY 2 DESC`)).rows);
    console.log('locale do console dos donos de ticket refund_page');
    console.table((await c.query(`SELECT COALESCE(u.locale,'(sem conta)') locale, count(*)::int n FROM zapspy_tickets t LEFT JOIN zapspy_users u ON lower(u.email)=lower(t.email) WHERE t.source='refund_page' GROUP BY 1 ORDER BY 2 DESC`)).rows);
    c.release(); await p.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
