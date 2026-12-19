'use strict';
// Fim a fim: sobe o app e manda um postback PerfectPay de teste com aff_host,
// conferindo que o Purchase vai pro pixel do host (e nao pro global).
process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

const { Client } = require('pg');
const TOKEN = '83f1010d63142e93207d446ba687b6a2';
const CODE = 'PP_TESTE_AFFHOST_' + Date.now();

(async () => {
    const db = new Client({
        host: 'servxeon-64ram', port: 5432, database: 's_guardnest_app',
        user: 's_guardnest_app', password: '2cb7c39ccb9740cf69e3537e74040d025909',
    });
    await db.connect();

    const body = {
        token: TOKEN,
        code: CODE,
        sale_amount: 97,
        sale_status_enum: 2,
        payment_type_enum: 1,
        date_created: new Date().toISOString(),
        date_approved: new Date().toISOString(),
        product: { code: 'PPPBFSK2', name: 'Teste aff_host' },
        plan: { code: 'PLAN_TESTE', name: 'Teste' },
        customer: {
            full_name: 'Teste AffHost', email: `teste.affhost.${Date.now()}@example.com`,
            phone: '5511999999999', country: 'BR', language: 'pt',
        },
        metadata: { aff_host: 'infidelit.com', src: 'PPA269L5', sck: 'v_1797456187172_owdss09cm' },
    };

    const res = await fetch('https://tryfidelo.pro/api/postback/perfectpay', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    console.log('HTTP', res.status, (await res.text()).slice(0, 200));

    // o Purchase sai no catch-up (setImmediate) — espera e confere o log
    let row = null;
    for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const q = await db.query(`select pixel_id, pixel_name, event_source_url, capi_success
            from capi_purchase_logs where transaction_id = $1`, ['PP_' + CODE]);
        if (q.rows.length) { row = q.rows[0]; break; }
    }

    console.log('transaction gravada:', (await db.query(
        `select raw_data->'metadata'->>'aff_host' aff_host from transactions where transaction_id=$1`,
        ['PP_' + CODE])).rows[0]);

    if (!row) console.log('SEM log de CAPI ainda (pode precisar do catch-up manual)');
    else {
        console.log('capi_purchase_logs:', JSON.stringify(row));
        const okPixel = row.pixel_id === '2620244388495518';
        console.log(okPixel ? 'PASSOU: pixel do dominio infidelit' : 'FALHOU: pixel ' + row.pixel_id);
        console.log('url:', row.event_source_url);
    }
    await db.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
