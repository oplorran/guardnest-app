const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const MAPA = { 1: 'pending_payment', 2: 'approved', 5: 'cancelled', 6: 'cancelled', 7: 'refunded', 9: 'chargeback' };

(async () => {
    await c.connect();
    const r = await c.query(`select id, body from postback_logs
        where created_at >= now() - interval '120 minutes' and content_type = 'perfectpay_webhook' and (body->>'code') is not null
        order by id`);

    // agrupa por codigo preservando a ordem em que chegou
    const seq = new Map();
    for (const row of r.rows) {
        const d = row.body;
        const code = String(d.code || '').toUpperCase();
        const st = MAPA[Number(d.sale_status_enum)] || null;
        if (!seq.has(code)) seq.set(code, []);
        seq.get(code).push({ logId: row.id, status: st });
    }

    const comMaisDeUm = [...seq.entries()].filter(([, v]) => v.filter((x) => x.status).length > 1);
    console.log('codigos com 2+ eventos de status:', comMaisDeUm.length);

    let divergentes = 0;
    const exemplos = [];
    for (const [code, eventos] of comMaisDeUm) {
        const ultimoStatusDoReplay = eventos.filter((x) => x.status).at(-1).status;
        const tx = await c.query(`select status from transactions where upper(transaction_id) in ($1, 'PP_' || $1) limit 1`, [code]);
        if (!tx.rows.length) continue;
        const atual = tx.rows[0].status;
        if (atual !== ultimoStatusDoReplay) {
            divergentes++;
            if (exemplos.length < 6) exemplos.push({ code, sequencia: eventos.map((e) => e.status), ultimoDoReplay: ultimoStatusDoReplay, banco: atual });
        }
    }

    console.log('divergentes (banco != ultimo evento do replay):', divergentes);
    console.log(JSON.stringify(exemplos, null, 2));
    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
