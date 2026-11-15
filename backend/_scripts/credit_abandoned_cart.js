// Email de carrinho abandonado de crédito (recarga pendente).
// Busca recargas pendentes nas últimas 48h cujo email não tem nenhuma recarga
// approved, agrupa por email, e prepara o envio via Resend.
//
// Uso: NODE_ENV=production node _scripts/credit_abandoned_cart.js
//   --dry-run   (default) lista candidatos e template, NÃO envia
//   --execute   envia de fato (cuidado!)
'use strict';
const { Client } = require('pg');

const DRY = !process.argv.includes('--execute');
const RESEND_API_KEY = process.env.RESEND_API_KEY;

const CONSOLE_URL = process.env.CONSOLE_APP_URL || process.env.NUDGE_APP_URL || 'https://stalker.xaimonitor.com';
const FROM_EMAIL = process.env.RESEND_FROM_RECOVERY || process.env.RESEND_FROM || 'noreply@xaimonitor.com';
const FROM_NAME = 'ZappDetect';

const FIND_SQL = `
  WITH pending AS (
    SELECT DISTINCT ON (lower(r.email))
      lower(r.email) AS email,
      r.credits,
      r.amount_cents,
      r.created_at,
      u.locale,
      u.name
    FROM zapspy_recharges r
    LEFT JOIN zapspy_users u ON lower(u.email) = lower(r.email)
    WHERE r.status = 'pending'
      AND r.created_at > now() - interval '48 hours'
      AND NOT EXISTS (
        SELECT 1 FROM zapspy_recharges a
         WHERE lower(a.email) = lower(r.email)
           AND a.status = 'approved'
      )
      AND r.recovery_emailed_at IS NULL
    ORDER BY lower(r.email), r.created_at DESC
  )
  SELECT * FROM pending
  ORDER BY created_at DESC
`;

const COPY = {
  en: {
    subject: 'Your credits are waiting',
    greeting: 'Hi',
    p1: 'You started a recharge of <strong>%CREDITS% credits</strong> but the payment wasn\'t completed.',
    p2: 'Your credits are still reserved and waiting. Complete the purchase now — it only takes a moment.',
    p3: '⚡ <strong>Bonus:</strong> complete within the next 24h and get <strong>extra bonus credits</strong> applied instantly.',
    cta: 'Complete my recharge',
    help: 'If you had any trouble paying, just reply to this email.',
    signoff: 'ZappDetect Team',
    unsub: 'Unsubscribe',
  },
  pt: {
    subject: 'Seus créditos estão esperando',
    greeting: 'Olá',
    p1: 'Você começou uma recarga de <strong>%CREDITS% créditos</strong> mas o pagamento não foi concluído.',
    p2: 'Seus créditos ainda estão reservados. Conclua a compra agora — é rápido.',
    p3: '⚡ <strong>Bônus:</strong> conclua nas próximas 24h e ganhe <strong>créditos bônus extras</strong> aplicados na hora.',
    cta: 'Concluir minha recarga',
    help: 'Qualquer dificuldade no pagamento, é só responder este e-mail.',
    signoff: 'Equipe ZappDetect',
    unsub: 'Cancelar inscrição',
  },
  es: {
    subject: 'Tus créditos te están esperando',
    greeting: 'Hola',
    p1: 'Comenzaste una recarga de <strong>%CREDITS% créditos</strong> pero el pago no se completó.',
    p2: 'Tus créditos siguen reservados. Completa la compra ahora — es rápido.',
    p3: '⚡ <strong>Bonus:</strong> completa en las próximas 24h y recibe <strong>créditos bonus extra</strong> al instante.',
    cta: 'Completar mi recarga',
    help: 'Si tuviste alguna dificultad con el pago, solo responde a este correo.',
    signoff: 'Equipo ZappDetect',
    unsub: 'Cancelar suscripción',
  },
  fr: {
    subject: 'Tes crédits t\'attendent',
    greeting: 'Bonjour',
    p1: 'Tu as commencé une recharge de <strong>%CREDITS% crédits</strong> mais le paiement n\'a pas abouti.',
    p2: 'Tes crédits sont toujours réservés. Termine l\'achat maintenant — c\'est rapide.',
    p3: '⚡ <strong>Bonus :</strong> termine dans les 24h et reçois des <strong>crédits bonus</strong> appliqués aussitôt.',
    cta: 'Terminer ma recharge',
    help: 'En cas de souci de paiement, réponds simplement à cet e-mail.',
    signoff: 'L\'équipe ZappDetect',
    unsub: 'Se désabonner',
  },
  it: {
    subject: 'I tuoi crediti ti aspettano',
    greeting: 'Ciao',
    p1: 'Hai iniziato una ricarica di <strong>%CREDITS% crediti</strong> ma il pagamento non è stato completato.',
    p2: 'I tuoi crediti sono ancora riservati. Completa l\'acquisto ora — è veloce.',
    p3: '⚡ <strong>Bonus:</strong> completa entro 24h e ricevi <strong>crediti bonus extra</strong> applicati subito.',
    cta: 'Completare la ricarica',
    help: 'Se hai avuto problemi col pagamento, rispondi a questa email.',
    signoff: 'Il team ZappDetect',
    unsub: 'Annulla iscrizione',
  },
  de: {
    subject: 'Deine Credits warten auf dich',
    greeting: 'Hallo',
    p1: 'Du hast eine Aufladung von <strong>%CREDITS% Credits</strong> gestartet, aber die Zahlung wurde nicht abgeschlossen.',
    p2: 'Deine Credits sind noch reserviert. Schließe den Kauf jetzt ab — es dauert nur einen Moment.',
    p3: '⚡ <strong>Bonus:</strong> Schließe innerhalb von 24h ab und erhalte <strong>Extra-Bonus-Credits</strong> sofort.',
    cta: 'Meine Aufladung abschließen',
    help: 'Bei Zahlungsproblemen antworte einfach auf diese E-Mail.',
    signoff: 'ZappDetect Team',
    unsub: 'Abmelden',
  },
};

function getLocale(raw) {
  const l = (raw || 'en').toLowerCase().slice(0, 2);
  return COPY[l] ? l : 'en';
}

function buildHtml(locale, credits) {
  const c = COPY[locale];
  const rechargeUrl = `${CONSOLE_URL}/dashboard?recharge=1`;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;"><tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px;color:#333;font-size:15px;line-height:1.6;">
<p>${c.greeting},</p>
<p>${c.p1.replace(/%CREDITS%/g, credits)}</p>
<p>${c.p2}</p>
<p>${c.p3}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;"><tr>
<td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5);border-radius:6px;">
<a href="${rechargeUrl}" target="_blank" style="display:inline-block;padding:15px 34px;color:#fff;text-decoration:none;font-size:15px;font-weight:bold;">${c.cta}</a>
</td></tr></table>
<p style="color:#777;font-size:13px;">${c.help}</p>
<p>${c.signoff}</p>
</td></tr>
<tr><td style="padding:0 40px 30px 40px;color:#999;font-size:11px;line-height:1.4;text-align:center;">
<p>ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR</p>
<p><a href="mailto:suportwhatsdetect@gmail.com?subject=unsubscribe" style="color:#999;">${c.unsub}</a></p>
</td></tr></table>
</td></tr></table></body></html>`;
}

(async () => {
  const c = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await c.connect();

  const { rows } = await c.query(FIND_SQL);
  console.log(`\n=== Carrinho abandonado de crédito (48h, sem approved) ===`);
  console.log(`  Encontrados: ${rows.length} emails únicos com recarga pendente\n`);

  if (!rows.length) {
    console.log('Nenhum candidato encontrado.');
    await c.end();
    return;
  }

  const byLocale = {};
  for (const r of rows) {
    const l = getLocale(r.locale);
    byLocale[l] = (byLocale[l] || 0) + 1;
  }
  console.log('  Por idioma:');
  for (const [l, n] of Object.entries(byLocale)) console.log(`    ${l}: ${n}`);

  console.log('\n  Amostra (até 10):');
  for (const r of rows.slice(0, 10)) {
    console.log(`    ${r.email}  créditos=${r.credits}  valor_cents=${r.amount_cents}  locale=${getLocale(r.locale)}  em=${r.created_at}`);
  }
  if (rows.length > 10) console.log(`    ... e mais ${rows.length - 10}`);

  console.log('\n=== Template do email (EN, 600 créditos) ===');
  console.log(buildHtml('en', 600));

  if (DRY) {
    console.log('\n*** DRY-RUN — nenhum email enviado. Use --execute pra enviar. ***');
    console.log(`  Seriam enviados: ${rows.length} emails`);
    await c.end();
    return;
  }

  if (!RESEND_API_KEY) {
    console.error('\nERRO: RESEND_API_KEY não definida. Abortando.');
    await c.end();
    process.exit(1);
  }

  console.log(`\n*** EXECUTANDO envio de ${rows.length} emails ***\n`);
  let sent = 0;
  let fail = 0;

  for (const r of rows) {
    const locale = getLocale(r.locale);
    const copy = COPY[locale];
    const credits = r.credits || 0;
    const html = buildHtml(locale, credits);
    const text = html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: `${FROM_NAME} <${FROM_EMAIL}>`,
          to: [r.email],
          subject: copy.subject,
          html,
          text,
        }),
      });

      if (res.ok) {
        await c.query(
          `UPDATE zapspy_recharges SET recovery_emailed_at = now()
            WHERE lower(email) = lower($1) AND status='pending' AND recovery_emailed_at IS NULL`,
          [r.email],
        );
        sent++;
        if (sent <= 5 || sent % 20 === 0) console.log(`  [${sent}] ${r.email} ✓`);
      } else {
        const body = await res.text();
        fail++;
        console.error(`  ERRO ${r.email}: ${res.status} ${body.slice(0, 100)}`);
      }
    } catch (e) {
      fail++;
      console.error(`  ERRO ${r.email}: ${e.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  console.log(`\n=== Resultado ===`);
  console.log(`  Enviados: ${sent}`);
  console.log(`  Falhas: ${fail}`);

  await c.end();
})().catch((e) => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
