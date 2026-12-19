require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
const rv = require('../src/lib/renovacao-origem');
(async () => {
    // Só comissão: não toca em log de CAPI (já enviado), então não duplica evento.
    const { rows } = await pool.query(
        `SELECT t.transaction_id, t.raw_data, o.raw_data o
           FROM transactions t
           JOIN transactions o ON o.transaction_id = t.raw_data->'_origemRenovacao'->>'transactionId'
          WHERE t.created_at > NOW() - INTERVAL '30 days'
            AND t.raw_data->'_origemRenovacao'->>'transactionId' IS NOT NULL
            AND COALESCE(t.raw_data->'commission'->0->>'commission_amount','0') IN ('0','0.00')`);
    console.log('renovacoes sem comissao:', rows.length);
    let fix = 0;
    for (const r of rows) {
        const od = (r.o._paggins && r.o._paggins.data) || {};
        const ac = parseFloat(od.affiliateCommission);
        if (!Number.isFinite(ac) || ac <= 0) continue;
        const tOrig = parseFloat(od.totalAmount);
        const tDest = parseFloat(((r.raw_data._paggins || {}).data || {}).totalAmount);
        const v = (Number.isFinite(tOrig) && tOrig > 0 && Number.isFinite(tDest) && tDest > 0) ? Math.round(ac * (tDest / tOrig) * 100) / 100 : Math.round(ac * 100) / 100;
        await pool.query(
            `UPDATE transactions
                SET raw_data = jsonb_set(
                        jsonb_set(raw_data, '{commission}', jsonb_build_array(jsonb_build_object(
                            'affiliation_code', raw_data->'_origemRenovacao'->>'affiliateCode',
                            'affiliation_type_enum', '5',
                            'affiliation_type_enum_key', 'affiliate',
                            'commission_amount', $2::numeric)), true),
                        '{_paggins,data,affiliateCommission}', to_jsonb($2::numeric), true)
              WHERE transaction_id = $1`, [r.transaction_id, v]);
        fix++;
    }
    console.log('corrigidas:', fix);
    await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
