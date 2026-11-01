'use strict';
// Diagnóstico READ-ONLY das recusas do cu1. Não escreve nada.
//   NODE_ENV=production DATABASE_URL=... node _scripts/cu1-refusal-diag.js
// cu1 = product.code PPPBFB5D. Status: aprovado(2/8/10) vs recusado(5).

const { Pool } = require('pg');
const CU1_PPP = 'PPPBFB5D';
const CU1_PPU = 'PPU38CQFJNL';

const rank = (en) => {
  const n = String(en || '');
  if (n === '2' || n === '8' || n === '10') return { b: 'aprovado', r: 6 };
  if (n === '5') return { b: 'recusado', r: 5 };
  if (n === '1' || n === '3' || n === '4' || n === '16') return { b: 'pendente', r: 4 };
  if (n === '7' || n === '9') return { b: 'reemb/CB', r: 3 };
  if (n === '6' || n === '11' || n === '13') return { b: 'cancel', r: 2 };
  if (n === '12') return { b: 'precheck', r: 1 };
  return { b: 'outro', r: 0 };
};

function tallyPrint(title, arr, keyFn) {
  const m = new Map();
  for (const x of arr) {
    const k = keyFn(x) || '(vazio)';
    m.set(k, (m.get(k) || 0) + 1);
  }
  const rows = [...m.entries()].sort((a, b) => b[1] - a[1]);
  const total = arr.length || 1;
  console.log(`\n${title} (n=${arr.length})`);
  for (const [k, v] of rows) {
    console.log(`  ${String(v).padStart(3)}  ${(100 * v / total).toFixed(0).padStart(3)}%  ${k}`);
  }
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

  const { rows } = await pool.query(
    `SELECT (body::jsonb->>'code') AS code,
            (body::jsonb->>'sale_status_enum') AS en,
            (body::jsonb->>'sale_status_detail') AS detail,
            (body::jsonb->>'payment_method_enum_key') AS pay_method,
            (body::jsonb->>'payment_type_enum_key') AS pay_type,
            (body::jsonb->>'installments') AS installments,
            (body::jsonb->>'sale_amount') AS amount,
            (body::jsonb->>'currency_enum_key') AS currency,
            (body::jsonb->'customer'->>'country') AS country,
            (body::jsonb->'customer'->>'language') AS lang
       FROM postback_logs
      WHERE content_type='perfectpay_webhook'
        AND (upper(coalesce(body::jsonb->'product'->>'code',''))=$1
             OR upper(coalesce(body::jsonb->'plan'->>'code',''))=$2)`,
    [CU1_PPP, CU1_PPU],
  );

  // Dedup por venda (code), status terminal de maior rank.
  const sale = new Map();
  for (const r of rows) {
    const { b, r: rk } = rank(r.en);
    const key = r.code || Math.random().toString();
    const cur = sale.get(key);
    if (!cur || rk > cur._rk) sale.set(key, { ...r, bucket: b, _rk: rk });
  }
  const all = [...sale.values()];
  const aprov = all.filter((x) => x.bucket === 'aprovado');
  const recus = all.filter((x) => x.bucket === 'recusado');

  console.log('================ DIAGNÓSTICO cu1 ================');
  console.log(`Vendas únicas cu1: ${all.length}  |  aprovadas: ${aprov.length}  |  recusadas: ${recus.length}`);
  console.log(`Aprovação: ${(100 * aprov.length / (aprov.length + recus.length || 1)).toFixed(1)}%`);

  console.log('\n########## RECUSADAS ##########');
  tallyPrint('MOTIVO da recusa (sale_status_detail)', recus, (x) => x.detail);
  tallyPrint('Método de pagamento', recus, (x) => x.pay_method);
  tallyPrint('Parcelas (installments)', recus, (x) => x.installments);
  tallyPrint('País', recus, (x) => x.country);
  tallyPrint('Idioma', recus, (x) => x.lang);
  tallyPrint('Moeda', recus, (x) => x.currency);

  console.log('\n########## APROVADAS (comparação) ##########');
  tallyPrint('Método de pagamento', aprov, (x) => x.pay_method);
  tallyPrint('Parcelas (installments)', aprov, (x) => x.installments);
  tallyPrint('País', aprov, (x) => x.country);

  await pool.end();
}

main().catch((e) => { console.error('ERRO', e.message); process.exit(1); });
