const { Client } = require('pg');

const c = new Client({
    host: 'servxeon-64ram',
    port: 5432,
    database: 's_guardnest_app',
    user: 's_guardnest_app',
    password: '2cb7c39ccb9740cf69e3537e74040d025909',
});

const TESTE = `((body->>'code') like 'TESTE%' or (body->>'code') like 'PPCPMTESTE%' or (body->>'code') in ('xxx','naoexiste','nao-exis'))`;

(async () => {
    await c.connect();

    const total = await c.query(`select content_type, count(*) n from postback_logs
        where created_at >= now() - interval '120 minutes' group by 1`);
    console.log('== linhas totais por tipo');
    console.log(JSON.stringify(total.rows, null, 2));

    const reais = await c.query(`
        select
          count(*) as webhooks_reais,
          count(distinct upper(body->>'code')) as codigos_distintos
        from postback_logs
        where created_at >= now() - interval '120 minutes'
          and content_type = 'perfectpay_webhook'
          and (body->>'code') is not null
          and not ${TESTE}`);
    console.log('\n== webhooks reais (sem meus testes)');
    console.log(JSON.stringify(reais.rows, null, 2));

    const bridge = await c.query(`select count(*) n from postback_logs
        where created_at >= now() - interval '120 minutes' and content_type = 'credit_recharge'`);
    console.log('\n== encaminhamentos p/ bridge de creditos:', bridge.rows[0].n);

    await c.end();
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
