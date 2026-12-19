'use strict';
// E2E final: venda de teste com aff_host E com fbc (sinal Meta), para chegar no
// envio. Confere que o Purchase sai no pixel do dominio e nao no global.
const { Client } = require('pg');
const TOKEN = '83f1010d63142e93207d446ba687b6a2';
const CODE = 'PP_TESTE_FINAL_' + Date.now();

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
        product: { code: 'PPPBFSK2', name: 'Teste final aff_host' },
        plan: { code: 'PLAN_TESTE', name: 'Teste' },
        customer: {
            full_name: 'Teste Final', email: `teste.final.${Date.now()}@example.com`,
            phone: '5511988887777', country: 'BR', state: 'SP', city: 'Sao Paulo', language: 'pt',
        },
        metadata: {
            aff_host: 'infidelit.com', src: 'PPA269L5', sck: 'v_1797456187172_owdss09cm',
            _fbc: 'fb.1.' + Date.now() + '.TESTEAFFHOST', _fbp: 'fb.1.' + Date.now() + '.999',
        },
    };

    const res = await fetch('https://tryfidelo.pro/api/postback/perfectpay', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    console.log('webhook HTTP', res.status);

    const tr = await db.query(`select transaction_id, status, raw_data->'metadata'->>'aff_host' aff
        from transactions where email like 'teste.final.%' order by created_at desc limit 1`);
    console.log('gravada:', JSON.stringify(tr.rows[0]));
    const txid = tr.rows[0] && tr.rows[0].transaction_id;

    let row = null;
    for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const q = await db.query(`select pixel_id, pixel_name, event_source_url, capi_success
            from capi_purchase_logs where transaction_id = $1`, [txid]);
        if (q.rows.length && q.rows[0].pixel_id) { row = q.rows[0]; break; }
    }

    if (!row) { console.log('sem log com pixel ainda'); }
    else {
        console.log('log:', JSON.stringify(row));
        console.log(row.pixel_id === '2620244388495518'
            ? '>>> PASSOU: pixel do dominio infidelit.com'
            : '>>> OLHAR: pixel ' + row.pixel_id);
    }
    await db.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
