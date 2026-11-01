'use strict';
/*
 * MODELO (não é dado real) do trade-off preço × aprovação do cu1.
 * Base empírica (diagnóstico de 31/ago, n=66 tentativas no cu1 @ $49):
 *   - aprovadas: 26
 *   - recusadas: 40  ->  sem saldo (nb)=20 | bloqueio/velocity (bl)=12 | não-autoriz (na)=8
 *
 * Premissa-chave: quem aprovou @ $49 continua aprovando a preço menor (cobrança
 * menor no mesmo cartão). O ganho vem de RECUPERAR recusadas a preço menor.
 * A elasticidade real foi perdida (Railway), então uso curvas explícitas e mostro
 * um cenário BASE e um OTIMISTA (cartões "por pouco" sem saldo).
 */

const APROV = 26;
const SEG = { nb: 20, bl: 12, na: 8 };
const P0 = 49;
const SPAN = 40; // de 49 -> 9

// Fração de cada segmento recuperada ao preço X (X<=49). bl é quase insensível
// a valor (é bloqueio por 2ª cobrança rápida no mesmo cartão).
function recov(X, mode) {
  const t = Math.max(0, Math.min(1, (P0 - X) / SPAN)); // 0 em 49, 1 em 9
  if (mode === 'otimista') {
    return {
      nb: Math.min(0.90, 1.30 * t),
      bl: Math.min(0.30, 0.30 * t),
      na: Math.min(0.60, 0.70 * t),
    };
  }
  return { nb: 0.70 * t, bl: 0.20 * t, na: 0.35 * t }; // base
}

function recovered(X, mode) {
  const r = recov(X, mode);
  return SEG.nb * r.nb + SEG.bl * r.bl + SEG.na * r.na;
}

const TOT = APROV + SEG.nb + SEG.bl + SEG.na; // 66
const baseRev = APROV * P0; // 1274

function row(label, approvals, price) {
  const rev = approvals * price;
  const perAtt = rev / TOT;
  const apr = (100 * approvals) / TOT;
  const vs = (100 * (rev - baseRev)) / baseRev;
  return `${label.padEnd(26)} | aprov ${approvals.toFixed(1).padStart(5)} (${apr.toFixed(0).padStart(2)}%) | $/tent ${perAtt.toFixed(2).padStart(6)} | receita ${rev.toFixed(0).padStart(5)} | vs hoje ${(vs >= 0 ? '+' : '') + vs.toFixed(0)}%`;
}

console.log('BASELINE HOJE (cu1 @ $49):');
console.log('  ' + row('$49 (atual)', APROV, P0));

for (const mode of ['base', 'otimista']) {
  console.log(`\n=== CORTE DE PREÇO PLANO — elasticidade ${mode.toUpperCase()} ===`);
  for (const X of [49, 39, 29, 19, 12]) {
    const appr = APROV + recovered(X, mode);
    console.log('  ' + row(`preço $${X}`, appr, X));
  }
}

// DOWNSELL: mantém cu1 @ $49 (26 aprovam) e oferta um fallback + barato SÓ para
// as 40 recusadas. bl (velocity) quase não recupera (mesmo cartão de novo).
console.log('\n=== DOWNSELL PÓS-RECUSA (mantém $49 + fallback só p/ recusadas) ===');
for (const mode of ['base', 'otimista']) {
  for (const Xd of [29, 19, 12]) {
    const r = recov(Xd, mode);
    const rec = SEG.nb * r.nb + SEG.na * r.na + SEG.bl * (r.bl * 0.3); // velocity penalizado
    const rev = baseRev + rec * Xd; // aditivo, sem canibalizar os 26
    const perAtt = rev / TOT;
    const vs = (100 * (rev - baseRev)) / baseRev;
    console.log(
      `  [${mode}] fallback $${Xd}`.padEnd(26) +
        ` | recupera ${rec.toFixed(1).padStart(4)} | receita ${rev.toFixed(0).padStart(5)} | vs hoje +${vs.toFixed(0)}%`,
    );
  }
}
