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

    const porDia = await c.query(`
        select to_char(date_approved, 'YYYY-MM-DD') d, count(*) n
        from (
            select case when (body->>'date_approved') is not null then (body->>'date_approved')::timestamp
                        when (body->>'date_created') is not null then (body->>'date_created')::timestamp
                        when (body->>'data_venda') is not null then (body->>'data_venda')::timestamp
                        else null end as date_approved
            from postback_logs
            where created_at >= now() - interval '120 minutes' and (body->>'code') is not null
        ) s where date_approved >= '2026-12-16' group by 1 order by 1`);

    console.log('== eventos por data do fato');
    console.log(JSON.stringify(porDia.rows, null, 2));

    const semData = await c.query(`select count(*) from postback_logs
        where created_at >= now() - interval '120 minutes'
          and (body->>'date_approved') is null and (body->>'date_created') is null`);
    console.log('\nsem campo de data (bridge credit_recharge):', semData.rows[0].count);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
