require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
const rv = require('../src/lib/renovacao-origem');
(async () => {
    // Payload como a PerfectPay/Paggins entrega numa renovação: metadata null e commission [].
    const body = {
        token: 'x', code: 'PP_PG_TESTE_XYZ', sale_amount: '37', sale_status_enum: '2',
        customer: { email: 'teste@exemplo.com' },
        product: { code: 'PPPBE8FE', name: 'Detector' },
        metadata: { src: null, sck: null, utm_source: null },
        commission: [],
        _paggins: { data: {
            orderId: 'PP_PG_TESTE_XYZ', affiliateCode: null, totalAmount: '37',
            conversionData: { subscriptionRenewal: { originOrderId: '99999999' } },
        } },
    };
    // origem real do Gabriel para provar a herança
    const { rows } = await pool.query(
        `SELECT raw_data->'_paggins'->'data'->>'orderId' oid FROM transactions
          WHERE raw_data->'commission'->0->>'affiliation_code'='GABRIE9726' AND status='approved'
          LIMIT 1`);
    body._paggins.data.conversionData.subscriptionRenewal.originOrderId = rows[0].oid;
    const out = await rv.ligarOrigem(pool, { body, transactionId: 'PP_PG_TESTE_XYZ' });
    console.log('origem resolvida:', out.origem, '| afiliado:', out.affiliateCode);
    console.log('commission:', JSON.stringify(body.commission));
    console.log('affiliateCommission:', body._paggins.data.affiliateCommission);
    console.log('metadata.utm_source:', body.metadata.utm_source, '| src:', body.metadata.src);
    const { hasPaidMetaSignal } = require('../src/lib/meta-attribution');
    const st = body._origemRenovacao;
    console.log('gate sinal pago:', hasPaidMetaSignal({ fbc: st.fbc, fbclid: st.fbclid, utmSource: st.utm_source, atk: st.atk }));
    await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
