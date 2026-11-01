'use strict';
// READ-ONLY. Lista exata do que precisa de mapa produto->checkout.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };

const CRED = `(COALESCE(body->'product'->>'name', body->>'productName','') ~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost')`;
const RECUSA = `body->>'sale_status_enum' IN ('5','6') AND body->>'sale_status_detail' IS NOT NULL
                AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'`;

(async () => {
    const rows = await q(`
        SELECT body->'product'->>'code' ppp,
               left(COALESCE(body->'product'->>'name','?'), 38) produto,
               body->'plan'->>'code' plano_code,
               left(COALESCE(body->'plan'->>'name','?'), 30) plano,
               count(*)::int recusas,
               round(sum(COALESCE(NULLIF(body->>'sale_amount','')::numeric,0)),2) usd
          FROM postback_logs
         WHERE created_at > now()-interval '30 days' AND ${RECUSA} AND NOT ${CRED}
         GROUP BY 1,2,3,4 ORDER BY 6 DESC`);
    console.log('PPP        PRODUTO                                 PLANO_CODE   PLANO                          RECUSAS      USD');
    let tot = 0, totn = 0;
    for (const r of rows) {
        console.log(
            String(r.ppp || '-').padEnd(11) + String(r.produto).padEnd(40) +
            String(r.plano_code || '-').padEnd(13) + String(r.plano).padEnd(31) +
            String(r.recusas).padStart(7) + String(r.usd).padStart(9));
        tot += Number(r.usd); totn += r.recusas;
    }
    console.log('\n' + String(rows.length) + ' combinacoes  |  ' + totn + ' recusas  |  US$ ' + tot.toFixed(2));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
