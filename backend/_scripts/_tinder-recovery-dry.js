// Seco: renderiza os 3 e-mails de recuperação do Tinder em HTML e mostra quem
// a query de elegibilidade pegaria AGORA (sem enviar nada).
const fs = require('fs');
const path = require('path');
const p = require('../src/database');
const rec = require('../src/services/tinder-recovery');

const OUT = path.join(require('os').tmpdir(), 'tinder-emails');
fs.mkdirSync(OUT, { recursive: true });

const DELAY_MIN = parseInt(process.env.TINDER_RECOVERY_DELAY_MIN || '45', 10);
const MAX_AGE_DAYS = parseInt(process.env.TINDER_RECOVERY_MAX_AGE_DAYS || '21', 10);

(async () => {
    const lead = { ig_handle: 'oplorran', name: 'Lorran Silva', email: 'comprador@exemplo.com' };
    for (const n of [1, 2, 3]) {
        const e = rec.buildEmail(lead, n);
        fs.writeFileSync(path.join(OUT, `email_${n}.html`), e.html);
        console.log(`\n── e-mail #${n} ──`);
        console.log('assunto :', e.subject);
        console.log('link    :', (e.html.match(/href="([^"]+cta\.html[^"]*)"/) || [])[1] || '(nao achou)');
        console.log('html    :', e.html.length, 'bytes | texto:', e.text.length, 'bytes');
        const semVar = /undefined|null|\[object/.test(e.html) ? 'TEM VARIAVEL VAZANDO' : 'ok';
        console.log('render  :', semVar);
    }
    console.log('\nHTMLs em:', OUT);

    // Quem a query pegaria agora
    const cand = await p.query(`
        SELECT ig_handle, email, name,
               to_char(contact_captured_at, 'DD/MM HH24:MI') AS captura,
               round(extract(epoch from (now() - contact_captured_at)) / 60)::int AS min_atras
          FROM tinder_spy_leads
         WHERE email IS NOT NULL AND email <> ''
           AND converted = false
           AND contact_captured_at IS NOT NULL
           AND contact_captured_at <= now() - ($1 || ' minutes')::interval
           AND contact_captured_at >= now() - ($2 || ' days')::interval
         ORDER BY contact_captured_at DESC
         LIMIT 20
    `, [String(DELAY_MIN), String(MAX_AGE_DAYS)]);
    console.log(`\nelegiveis agora (captura entre ${DELAY_MIN}min e ${MAX_AGE_DAYS}d):`, cand.rows.length);
    if (cand.rows.length) console.table(cand.rows);

    const espera = await p.query(`
        SELECT email, round(extract(epoch from (now() - contact_captured_at)) / 60)::int AS min_atras
          FROM tinder_spy_leads
         WHERE email IS NOT NULL AND email <> '' AND converted = false
           AND contact_captured_at > now() - ($1 || ' minutes')::interval
    `, [String(DELAY_MIN)]);
    if (espera.rows.length) { console.log(`\nainda no periodo de carencia (<${DELAY_MIN}min):`); console.table(espera.rows); }
    process.exit(0);
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
