const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

(async () => {
    await c.connect();
    const q = async (label, sql) => {
        try { const r = await c.query(sql); console.log('== ' + label); console.log(JSON.stringify(r.rows, null, 2)); }
        catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    await q('codigos reenviados SEM transaction', `
        with pb as (
            select distinct upper(coalesce(body->>'code', body->>'transactionCode')) as code,
                   max(created_at) as visto
            from postback_logs
            where created_at >= now() - interval '120 minutes'
              and (body->>'code') is not null
            group by 1
        )
        select pb.code, pb.visto
        from pb left join transactions t on upper(t.transaction_id) in (pb.code, 'PP_' || pb.code)
        where t.id is null and pb.code not like 'TESTE%' and pb.code not like 'PPCPMTESTE%'`);

    await q('capi_purchase_logs 2h', `select status, count(*) from capi_purchase_logs where created_at >= now() - interval '120 minutes' group by 1 order by 2 desc`);

    await q('capi_purchase_logs por hora hoje', `select to_char(date_trunc('hour', created_at),'HH24:00') h, count(*) from capi_purchase_logs where created_at >= '2026-12-18' group by 1 order by 1`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
