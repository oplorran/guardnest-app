'use strict';
// READ-ONLY. De onde vem (e de onde NAO vem) o sinal de abertura/clique do
// disparo frio. Responde: da pra montar segmento de abridor/clicador de
// verdade, ou o que temos e amostra?
//
//   export DATABASE_URL="$(node _scripts/_db-ext.js --url)"
//   node _scripts/_engajamento-fonte.js
//
// UMA conexao, statement_timeout curto — ver a regra no PENDENCIAS.md sobre
// consulta orfa continuar rodando no banco depois de matar o script.
const { Client } = require('pg');
const c = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
});
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));

async function tenta(rotulo, sql) {
    try {
        const r = await c.query(sql);
        return r.rows;
    } catch (e) {
        console.log(`   [${rotulo}] falhou: ${e.message || e.code || 'erro sem mensagem'}`);
        return null;
    }
}

(async () => {
    await c.connect();
    await c.query(`SET statement_timeout='25s'`);

    t('1) AS TABELAS EXISTEM? (estimativa do planner, sem varrer)');
    const tabs = await tenta('tabelas', `
        SELECT c.relname AS tabela, c.reltuples::bigint AS est
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
           AND c.relname IN ('ac_events','email_tracking','email_tracking_events',
                             'resend_events','resend_suppressions','email_dispatch_log')
         ORDER BY 1`);
    for (const r of tabs || []) console.log('   ' + r.tabela.padEnd(24) + '~' + r.est);
    const existe = new Set((tabs || []).map((r) => r.tabela));
    for (const nome of ['ac_events', 'email_tracking', 'email_tracking_events', 'resend_events']) {
        if (!existe.has(nome)) console.log(`   AUSENTE: ${nome}`);
    }

    if (existe.has('ac_events')) {
        t('2) O AC MANDA ALGO? (ac_events por tipo)');
        const rows = await tenta('ac_events', `
            SELECT event_type, count(*)::int n, max(created_at) ultimo
              FROM ac_events GROUP BY 1 ORDER BY 2 DESC LIMIT 15`);
        if (rows && !rows.length) console.log('   VAZIA — o webhook do AC nunca recebeu nada.');
        for (const r of rows || []) {
            console.log('   ' + String(r.event_type || '(nulo)').padEnd(18) +
                String(r.n).padStart(8) + '   ultimo=' +
                (r.ultimo ? new Date(r.ultimo).toISOString().slice(0, 16) : '-'));
        }
    }

    if (existe.has('email_tracking')) {
        t('3) RASTREIO PROPRIO — quanto do envio tem pixel/link nosso (7d)');
        const rows = await tenta('email_tracking', `
            SELECT category, count(*)::int linhas, count(DISTINCT lower(email))::int pessoas
              FROM email_tracking
             WHERE created_at > now() - interval '7 days'
             GROUP BY 1 ORDER BY 2 DESC LIMIT 12`);
        if (rows && !rows.length) console.log('   nenhuma linha nos ultimos 7 dias.');
        for (const r of rows || []) {
            console.log('   ' + String(r.category || '(nulo)').padEnd(26) +
                'linhas=' + String(r.linhas).padStart(7) +
                '  pessoas=' + String(r.pessoas).padStart(7));
        }
    }

    if (existe.has('email_tracking_events')) {
        t('4) ABERTURA/CLIQUE PROPRIOS (7d)');
        const rows = await tenta('eventos', `
            SELECT event_type, count(*)::int eventos, count(DISTINCT track_id)::int envios
              FROM email_tracking_events
             WHERE created_at > now() - interval '7 days'
             GROUP BY 1 ORDER BY 2 DESC`);
        if (rows && !rows.length) console.log('   nenhum evento nos ultimos 7 dias.');
        for (const r of rows || []) {
            console.log('   ' + String(r.event_type).padEnd(12) +
                'eventos=' + String(r.eventos).padStart(8) +
                '  envios distintos=' + String(r.envios).padStart(7));
        }
    }

    if (existe.has('resend_events')) {
        t('5) RESEND — o que o provedor reporta (7d)');
        const rows = await tenta('resend', `
            SELECT event_type, count(*)::int n
              FROM resend_events
             WHERE created_at > now() - interval '7 days'
             GROUP BY 1 ORDER BY 2 DESC LIMIT 12`);
        for (const r of rows || []) {
            console.log('   ' + String(r.event_type).padEnd(22) + String(r.n).padStart(8));
        }
    }

    t('6) O DENOMINADOR — envios de blast em 7d, por canal');
    const canal = await tenta('canal', `
        SELECT CASE WHEN category = 'blast_resend' THEN 'Resend (blast novo)'
                    ELSE 'ActiveCampaign (resto)' END canal,
               count(*)::int envios
          FROM email_dispatch_log
         WHERE status = 'sent' AND category LIKE 'blast%'
           AND sent_at > now() - interval '7 days'
           AND coalesce(batch_id,'') NOT LIKE 'reconstruido-ac-%'
         GROUP BY 1 ORDER BY 2 DESC`);
    for (const r of canal || []) console.log('   ' + r.canal.padEnd(26) + String(r.envios).padStart(8));

    await c.end();
})().catch(async (e) => {
    console.error('FATAL', e.message || e.code || '(sem mensagem)');
    try { await c.end(); } catch (_) {}
    process.exit(1);
});
