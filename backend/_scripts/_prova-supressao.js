'use strict';
// READ-ONLY. Prova definitiva: quanto tempo passa entre NOS enviarmos o e-mail
// e o endereco ser suprimido? Se for segundos, foi o nosso proprio
// releaseAfterSend (robo), nao a pessoa clicando em "descadastrar".
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;

(async () => {
    const r = await q(`
        SELECT width_bucket(extract(epoch from s.created_at - d.sent_at), 0, 3600, 6) b,
               count(*)::int n,
               round(min(extract(epoch from s.created_at - d.sent_at))::numeric,0) min_s,
               round(max(extract(epoch from s.created_at - d.sent_at))::numeric,0) max_s
          FROM resend_suppressions s
          JOIN email_dispatch_log d ON lower(d.email)=s.email AND d.status='sent'
         WHERE s.reason='ac_unsubscribe' AND s.created_at >= d.sent_at
           AND s.created_at < d.sent_at + interval '24 hours'
         GROUP BY 1 ORDER BY 1`);
    console.log('\nTEMPO entre NÓS enviarmos e o endereço ser suprimido\n');
    const faixa = ['0–10 min', '10–20 min', '20–30 min', '30–40 min', '40–50 min', '50–60 min', 'mais de 1h'];
    for (const x of r) console.log('   ' + (faixa[(x.b || 7) - 1] || '?').padEnd(12) + String(x.n).padStart(7) +
        ' endereços   (de ' + x.min_s + 's a ' + x.max_s + 's)');

    const m = await q(`
        SELECT round(avg(extract(epoch from s.created_at - d.sent_at))::numeric,1) media_s,
               round(percentile_cont(0.5) WITHIN GROUP (
                   ORDER BY extract(epoch from s.created_at - d.sent_at))::numeric,1) mediana_s,
               count(*)::int n
          FROM resend_suppressions s
          JOIN email_dispatch_log d ON lower(d.email)=s.email AND d.status='sent'
         WHERE s.reason='ac_unsubscribe' AND s.created_at >= d.sent_at
           AND s.created_at < d.sent_at + interval '24 hours'`);
    console.log('\n   mediana: ' + m[0].mediana_s + ' segundos após o envio (' + m[0].n + ' casos)');
    console.log('   Uma pessoa de verdade precisa ABRIR o e-mail e CLICAR pra descadastrar.');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
