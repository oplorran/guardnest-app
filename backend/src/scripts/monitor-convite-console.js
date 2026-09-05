/**
 * Acompanhamento do convite ao console, da caixa de entrada até a recarga.
 *
 * Uso: node src/scripts/monitor-convite-console.js
 *
 * A pergunta que este script responde não é "quantos e-mails saíram" — isso o
 * log já diz e não paga a conta. É se o convite está fazendo a única coisa que
 * importa: colocar comprador dentro do painel, onde a recarga acontece.
 *
 * Por isso ele encadeia as quatro etapas em uma tela só. Quando a receita não
 * aparece, a etapa que quebrou fica visível sem precisar de outra consulta:
 *
 *   enviados -> entregues (bounce) -> contas criadas -> recarga
 *
 * Referência medida em 05/09/2026, antes deste disparo: comprador COM conta no
 * console rende R$ 9,62 de recarga; comprador SEM conta rende R$ 0,00, porque a
 * recarga só existe dentro do painel. Havia 11.071 compradores nunca convidados.
 */
require('dotenv').config({ quiet: true });
const { Client } = require('pg');

const CATEGORIA = 'blast_app_console_v1';
const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    statement_timeout: 120000,
});

const linha = (rot, val) => console.log('   ' + String(rot).padEnd(34) + String(val));

(async () => {
    await db.connect();
    console.log('\n=== CONVITE AO CONSOLE ===\n');

    // 1. Envio
    const envio = await db.query(`
        SELECT language,
               COUNT(*) FILTER (WHERE status = 'sent')::int enviados,
               COUNT(*) FILTER (WHERE status = 'sent' AND sent_at > now() - interval '24 hours')::int ultimas_24h,
               COUNT(*) FILTER (WHERE status = 'invalid')::int invalidos,
               COUNT(*) FILTER (WHERE status = 'error')::int erros,
               MAX(sent_at) ultimo
          FROM email_dispatch_log WHERE category = $1
         GROUP BY 1 ORDER BY 2 DESC`, [CATEGORIA]);
    console.log('1) ENVIO');
    console.log('   idioma  enviados   24h  invalidos  erros   ultimo');
    envio.rows.forEach((r) => {
        console.log('   ' + String(r.language).padEnd(8) + String(r.enviados).padStart(8) +
            String(r.ultimas_24h).padStart(6) + String(r.invalidos).padStart(11) +
            String(r.erros).padStart(7) + '   ' +
            (r.ultimo ? new Date(r.ultimo).toISOString().slice(0, 16) : '-'));
    });

    // 2. Fila restante
    const fila = await db.query(`
        WITH aud AS (
            SELECT LOWER(t.email) email FROM transactions t
             WHERE t.status = 'approved' AND t.email IS NOT NULL AND t.email <> ''
             GROUP BY 1)
        SELECT COUNT(*)::int restante FROM aud
         WHERE NOT EXISTS (SELECT 1 FROM email_dispatch_log d
                WHERE LOWER(d.email) = aud.email AND d.category = $1
                  AND d.status IN ('sent','invalid','skipped','error'))
           AND NOT EXISTS (SELECT 1 FROM zapspy_users u WHERE LOWER(u.email) = aud.email)`,
        [CATEGORIA]);
    console.log('\n2) FILA');
    linha('ainda nao convidados', fila.rows[0].restante);

    // 3. Conversão: contas criadas vindas do convite. O console grava a origem em
    // acq_source/acq_campaign no primeiro toque, então dá pra separar quem chegou
    // por este e-mail de quem chegou sozinho.
    const contas = await db.query(`
        SELECT COALESCE(acq_campaign, '(sem origem)') origem,
               COUNT(*)::int contas,
               COUNT(*) FILTER (WHERE created_at > now() - interval '24 hours')::int ultimas_24h,
               COUNT(*) FILTER (WHERE last_seen_at > now() - interval '24 hours')::int ativas_24h
          FROM zapspy_users GROUP BY 1 ORDER BY contas DESC LIMIT 8`);
    console.log('\n3) CONTAS CRIADAS (por origem)');
    console.log('   origem                    contas    24h  ativas24h');
    contas.rows.forEach((r) => {
        console.log('   ' + String(r.origem).slice(0, 24).padEnd(26) + String(r.contas).padStart(6) +
            String(r.ultimas_24h).padStart(7) + String(r.ativas_24h).padStart(11));
    });

    // 4. Receita. É o número que decide se o disparo se pagou.
    const rec = await db.query(`
        SELECT COALESCE(u.acq_campaign, '(sem origem)') origem,
               COUNT(DISTINCT r.email)::int recarregaram,
               ROUND(SUM(r.amount_cents) / 100.0, 2) receita
          FROM zapspy_recharges r
          JOIN zapspy_users u ON LOWER(u.email) = LOWER(r.email)
         WHERE r.status = 'approved'
         GROUP BY 1 ORDER BY 3 DESC NULLS LAST LIMIT 8`);
    console.log('\n4) RECARGA (receita dentro do console)');
    console.log('   origem                    pessoas    receita');
    rec.rows.forEach((r) => {
        console.log('   ' + String(r.origem).slice(0, 24).padEnd(26) + String(r.recarregaram).padStart(7) +
            String(r.receita).padStart(11));
    });

    const tot = await db.query(`
        SELECT COUNT(*)::int contas,
               (SELECT COUNT(*)::int FROM zapspy_users WHERE credits < 30) sem_saldo,
               (SELECT ROUND(SUM(amount_cents) / 100.0, 0) FROM zapspy_recharges WHERE status = 'approved') receita_total
          FROM zapspy_users`);
    console.log('\n5) CONSOLE HOJE');
    linha('contas totais', tot.rows[0].contas);
    linha('sem saldo (alvo de recarga)', tot.rows[0].sem_saldo);
    linha('receita de recarga acumulada', 'R$ ' + tot.rows[0].receita_total);

    console.log();
    await db.end();
})().catch((err) => {
    console.error('ERRO ' + err.message);
    process.exit(1);
});
