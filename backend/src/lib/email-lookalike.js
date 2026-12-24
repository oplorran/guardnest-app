'use strict';

/**
 * Email look-alike (checkout obfuscation).
 *
 * DESLIGADO em 12/2026: as páginas e o /go/pp mandam o e-mail REAL pro checkout.
 * O look-alike gerava bounce no e-mail de acesso e mandava o acesso pro endereço
 * errado quando a reversão falhava. Este módulo fica só pra resolver as compras
 * antigas, que o processador ainda devolve com o look-alike.
 *
 * ESTRATÉGIA (antiga): no checkout do processador (CenterPag/PerfectPay) enviamos uma
 * variação look-alike do e-mail (typo determinístico), enquanto o e-mail REAL
 * fica no nosso banco. Assim o processador guarda uma caixa que o comprador não
 * monitora -> reduz o reembolso "1 clique" na central do processador (o e-mail
 * de reembolso deles não chega ao comprador).
 *
 * SEGURANÇA: NADA do nosso lado usa o look-alike. No topo do webhook de compra
 * resolvemos de volta para o e-mail REAL (resolveRealEmail), então entrega
 * (ActiveCampaign), match do Meta (CAPI), transações, leads e acesso continuam
 * 100% com o e-mail real. O look-alike só existe nos registros do processador.
 *
 * IMPORTANTE: `emailLookalike` DEVE ser byte-a-byte idêntico à versão client-side
 * (nos cta-unified.html do WhatsApp e nos js/checkout.js do Instagram). Se mudar
 * o algoritmo aqui, mude no front também — senão o mapeamento look-alike->real quebra.
 */

/**
 * Transforma o e-mail real numa variação look-alike determinística.
 * Duplica a LETRA/NÚMERO mais próxima do meio da parte local
 * (ex.: joao@x.com -> joaao@x.com, maria.silva@x -> mariaa.silva@x).
 *
 * Duplica só alfanumérico de propósito: o Gmail IGNORA pontos ("."), então
 * duplicar um ponto ainda cairia na caixa real (não serviria). Duplicando uma
 * letra criamos um endereço diferente que não chega ao comprador.
 *
 * Determinístico: a mesma entrada sempre gera a mesma saída, então o valor
 * gravado em *_leads.email_checkout casa com o que o processador devolve.
 * (Mantém byte-a-byte igual à versão client-side.)
 */
function emailLookalike(email) {
  if (!email || typeof email !== 'string') return email;
  const at = email.indexOf('@');
  if (at < 1) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at); // inclui o '@'
  if (local.length < 3) return email; // curto demais p/ esconder o typo
  const isAlnum = (c) => /[a-z0-9]/i.test(c);
  const mid = Math.floor(local.length / 2);
  let found = -1;
  for (let d = 0; d < local.length; d++) {
    const l = mid - d, r = mid + d;
    if (l >= 0 && isAlnum(local.charAt(l))) { found = l; break; }
    if (r < local.length && isAlnum(local.charAt(r))) { found = r; break; }
  }
  if (found < 0) return email; // sem alfanumérico p/ duplicar
  return local.slice(0, found) + local.charAt(found) + local.slice(found) + domain;
}

/**
 * Inverte o look-alike de forma DETERMINÍSTICA, sem depender do banco.
 *
 * O look-alike duplica um alfanumérico, gerando um par adjacente idêntico. Para
 * reverter, testamos remover um char de cada par adjacente e re-aplicamos
 * `emailLookalike` no candidato: se o resultado bate EXATAMENTE com a entrada,
 * o candidato é o e-mail real (verificação exata, não heurística). Isso torna a
 * resolução robusta mesmo para leads antigos sem `email_checkout` gravado.
 * Devolve null quando a entrada não é um look-alike que geramos.
 */
function invertLookalike(incoming) {
  if (!incoming || typeof incoming !== 'string') return null;
  const at = incoming.indexOf('@');
  if (at < 2) return null;
  const local = incoming.slice(0, at);
  const domain = incoming.slice(at);
  const isAlnum = (c) => /[a-z0-9]/i.test(c);
  for (let i = 0; i < local.length - 1; i++) {
    if (local.charAt(i) === local.charAt(i + 1) && isAlnum(local.charAt(i))) {
      const candidate = local.slice(0, i) + local.slice(i + 1) + domain;
      if (emailLookalike(candidate) === incoming) return candidate;
    }
  }
  return null;
}

/**
 * Recebe o e-mail que veio do webhook do processador e devolve o e-mail REAL
 * do comprador, caso seja um look-alike que geramos (mapeado em
 * leads.email_checkout / insta_stalker_leads.email_checkout, ou revertido
 * deterministicamente via invertLookalike quando não há mapeamento no banco).
 *
 * No-op seguro: se não houver mapeamento nem inversão válida, devolve a própria
 * entrada. Pode ser chamado sempre, inclusive quando o look-alike está desligado.
 */
async function resolveRealEmail(pool, incoming) {
  if (!incoming || !pool) return incoming;
  try {
    const pair = await pool.query(
      `SELECT email_original FROM checkout_email_pairs
        WHERE LOWER(email_checkout) = LOWER($1)
        ORDER BY updated_at DESC LIMIT 1`,
      [incoming]
    );
    if (pair.rows.length && pair.rows[0].email_original) return pair.rows[0].email_original;

    const r = await pool.query(
      `SELECT email FROM leads
        WHERE email IS NOT NULL AND email_checkout IS NOT NULL
          AND LOWER(email_checkout) = LOWER($1)
        ORDER BY created_at DESC LIMIT 1`,
      [incoming]
    );
    if (r.rows.length && r.rows[0].email) return r.rows[0].email;

    const r2 = await pool.query(
      `SELECT email FROM insta_stalker_leads
        WHERE email IS NOT NULL AND email_checkout IS NOT NULL
          AND LOWER(email_checkout) = LOWER($1)
        ORDER BY created_at DESC LIMIT 1`,
      [incoming]
    );
    if (r2.rows.length && r2.rows[0].email) return r2.rows[0].email;
    // Fallback determinístico (não depende de email_checkout gravado): inverte o
    // look-alike e SÓ aceita se o candidato existir como e-mail REAL no banco.
    // Isso evita falso-positivo com e-mails reais que têm letras dobradas
    // (ex.: hello@x.com invertiria p/ helo@x.com — só usamos se helo@ existir).
    const inverted = invertLookalike(incoming);
    if (inverted) {
      const v = await pool.query(
        `SELECT email FROM leads WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [inverted]
      );
      if (v.rows.length && v.rows[0].email) return v.rows[0].email;
      const v2 = await pool.query(
        `SELECT email FROM insta_stalker_leads WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [inverted]
      );
      if (v2.rows.length && v2.rows[0].email) return v2.rows[0].email;
    }
  } catch (e) {
    console.error('resolveRealEmail error:', e.message);
  }
  return incoming;
}

module.exports = { emailLookalike, resolveRealEmail, invertLookalike };
