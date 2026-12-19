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
    const q = async (label, sql, params) => {
        try {
            const r = await c.query(sql, params);
            console.log('== ' + label);
            console.log(JSON.stringify(r.rows, null, 2));
        } catch (e) { console.log('== ' + label + ' ERRO: ' + e.message); }
    };

    // 1. severidade: logs de postback sem token, separando bridge de webhook real
    await q('bridge vs webhook', `select content_type, count(*) filter (where (body->>'token') is null) as sem_token, count(*) as total
                                 from postback_logs where created_at >= now() - interval '120 minutes' group by 1`);

    // 2. quantos codigos reenviados existem em transactions
    await q('reenviados que casam com transaction', `
        with pb as (
            select distinct upper(coalesce(body->>'code', body->>'transactionCode')) as code
            from postback_logs
            where created_at >= now() - interval '120 minutes'
              and coalesce(body->>'code', body->>'transactionCode') is not null
        )
        select count(*) as reenviados,
               count(t.transaction_id) as casados
        from pb left join transactions t on upper(t.transaction_id) in (pb.code, 'PP_' || pb.code)`);

    // 3. transacoes criadas nas ultimas 2h
    await q('transacoes criadas 2h', `select count(*) as criadas, min(created_at) as primeira, max(created_at) as ultima
                                      from transactions where created_at >= now() - interval '120 minutes'`);

    // 4. status das transacoes criadas 2h
    await q('status criadas 2h', `select status, count(*) from transactions where created_at >= now() - interval '120 minutes' group by 1 order by 2 desc`);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
