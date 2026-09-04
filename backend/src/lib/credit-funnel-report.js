'use strict';

/**
 * Relatório do funil de UPSELL DE CRÉDITOS (front de recarga -> cu1..cu7).
 * Fonte: postback_logs (content_type='perfectpay_webhook') — body cru do
 * PerfectPay com sale_status_enum + product.code + plan.code. É a única fonte
 * com RECUSAS (crédito não é gravado em `transactions`).
 *
 * Deduplica por venda (body.code) e usa o STATUS TERMINAL de maior "rank":
 *   aprovado(2/8/10) > recusado(5) > pendente(1/3/4/16) > reemb/CB(7/9)
 *   > cancel(6/11/13) > precheck(12).
 *
 * OBS: postback_logs só existe a partir de 28/ago (resto perdido no Railway).
 */

// `ppl` (plan.code) medido nos postbacks reais. Precisa estar aqui porque o
// mapa de recarga é montado primeiro e o loop dos CU sobrescreve: sem o plano
// listado, um CU identificado por plan.code seria contado como recarga.
const CU = [
  { step: 'cu1', ppp: 'PPPBFB5D', ppu: 'PPU38CQFJNL', ppl: 'PPLQQQARP' },
  { step: 'cu2', ppp: 'PPPBFB5E', ppu: 'PPU38CQFJNN', ppl: 'PPLQQQARQ' },
  { step: 'cu3', ppp: 'PPPBFB5F', ppu: 'PPU38CQFJNP', ppl: 'PPLQQQARR' },
  { step: 'cu4', ppp: 'PPPBFB5G', ppu: 'PPU38CQFJNR', ppl: 'PPLQQQARS' },
  { step: 'cu5', ppp: 'PPPBFB5H', ppu: 'PPU38CQFJNT', ppl: 'PPLQQQART' },
  { step: 'cu6', ppp: 'PPPBFB5I', ppu: 'PPU38CQFJO0', ppl: 'PPLQQQARU' },
  { step: 'cu7', ppp: 'PPPBFB5J', ppu: 'PPU38CQFJO2', ppl: 'PPLQQQARV' },
];

const up = (s) => String(s || '').toUpperCase();

// Antes havia uma lista de produtos de recarga aqui, porque o
// `credit-product.js` não listava o PT "Créditos Gram Espião" (PPPBF78R).
// Duas listas para a mesma pergunta é como um código fica de fora da que
// importa: o PPPBF78R estava só nesta, e no detector do postback aquele
// produto era reconhecido apenas pelo nome. Agora o `credit-product.js` é a
// fonte única e este módulo lê de lá.

function buildCodeMap() {
  let recarga = [];
  try {
    const cp = require('./credit-product');
    recarga = [
      ...(cp.CREDIT_PRODUCT_CODES || cp.CONSOLE_CREDIT_PRODUCT_CODES || []),
      ...(cp.CREDIT_PLAN_CODES || []),
      ...(cp.CREDIT_CHECKOUT_CODES || []),
    ];
  } catch (_) { /* módulo opcional */ }
  const map = new Map();
  for (const c of recarga) map.set(up(c), 'front (recarga)');
  for (const c of CU) {
    map.set(up(c.ppp), c.step);
    map.set(up(c.ppu), c.step);
    map.set(up(c.ppl), c.step);
  }
  return map;
}

const RANK = { aprovado: 6, recusado: 5, pendente: 4, 'reemb/CB': 3, cancel: 2, precheck: 1, outro: 0 };
function bucket(en) {
  const n = String(en || '');
  if (n === '2' || n === '8' || n === '10') return 'aprovado';
  if (n === '5') return 'recusado';
  if (n === '1' || n === '3' || n === '4' || n === '16') return 'pendente';
  if (n === '7' || n === '9') return 'reemb/CB';
  if (n === '6' || n === '11' || n === '13') return 'cancel';
  if (n === '12') return 'precheck';
  return 'outro';
}

const STEP_ORDER = ['front (recarga)', ...CU.map((c) => c.step)];

/**
 * @param {import('pg').Pool} pool
 * @param {{ sinceSql?: string }} [opts] sinceSql ex.: "AND created_at > now() - interval '48 hours'"
 * @returns {Promise<{ since: string, steps: Array<object> }>}
 */
async function creditFunnelReport(pool, opts = {}) {
  const sinceSql = opts.sinceSql || '';
  const codeToStep = buildCodeMap();

  const { rows } = await pool.query(
    `SELECT (body::jsonb->>'code') AS code,
            upper(coalesce(body::jsonb->'product'->>'code','')) AS pcode,
            upper(coalesce(body::jsonb->'plan'->>'code','')) AS plcode,
            (body::jsonb->>'sale_status_enum') AS en
     FROM postback_logs
     WHERE content_type='perfectpay_webhook' ${sinceSql}`,
  );

  const sale = new Map();
  for (const r of rows) {
    const step = codeToStep.get(r.pcode) || codeToStep.get(r.plcode);
    if (!step) continue;
    const b = bucket(r.en);
    const key = r.code || `${step}:${r.pcode}:${r.plcode}:${Math.random()}`;
    const cur = sale.get(key);
    if (!cur || RANK[b] > RANK[cur.bucket]) sale.set(key, { step, bucket: b });
  }

  const tally = {};
  for (const s of STEP_ORDER) tally[s] = { aprovado: 0, recusado: 0, pendente: 0, 'reemb/CB': 0, cancel: 0, precheck: 0, outro: 0 };
  for (const { step, bucket: b } of sale.values()) tally[step][b]++;

  const steps = [];
  let prevApr = null;
  for (const s of STEP_ORDER) {
    const t = tally[s];
    const chegou = t.aprovado + t.recusado + t.pendente + t.cancel + t.precheck + t['reemb/CB'] + t.outro;
    const tentativas = t.aprovado + t.recusado + t.cancel;
    const aprovPct = (t.aprovado + t.recusado) ? +((100 * t.aprovado) / (t.aprovado + t.recusado)).toFixed(1) : null;
    const chegouVsPrevApr = prevApr != null && prevApr > 0 ? +((100 * chegou) / prevApr).toFixed(1) : null;
    steps.push({
      etapa: s,
      chegou,
      aprovado: t.aprovado,
      recusado: t.recusado,
      pendente: t.pendente,
      cancel: t.cancel,
      precheck: t.precheck,
      tentativas,
      aprov_pct: aprovPct,
      chegou_vs_aprov_anterior_pct: chegouVsPrevApr,
    });
    prevApr = t.aprovado;
  }
  return { since: sinceSql ? sinceSql.replace(/^AND\s*/i, '') : 'all-time (desde 28/ago)', steps };
}

module.exports = { creditFunnelReport, STEP_ORDER, CU };
