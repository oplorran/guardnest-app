/**
 * Funil de UPSELL DE CRÉDITOS (PerfectPay): front de recarga -> cu1..cu7.
 * Usa o módulo compartilhado (mesma lógica do endpoint /api/admin/credit-funnel).
 *
 * "Tentou comprar" = aprovado + recusado (+ cancel). Como o upsell tem cloaking
 * (esconde preço e o botão de "não comprar"), quem CHEGA deveria gerar tentativa.
 * Se chegou_vs_aprov_anterior << 100% no cu1, tem gente recarregando e não
 * chegando/tentando o up1 = vazamento.
 *
 * Rodar: NODE_ENV=production DATABASE_URL="..." node _scripts/credit-upsell-funnel.js
 */
const pool = require('../src/database');
const { creditFunnelReport } = require('../src/lib/credit-funnel-report');

function print(title, rep) {
  console.log(`\n=== ${title} ===`);
  console.table(rep.steps.map((s) => ({
    etapa: s.etapa,
    chegou: s.chegou,
    aprov: s.aprovado,
    recus: s.recusado,
    pend: s.pendente,
    cancel: s.cancel,
    precheck: s.precheck,
    tent: s.tentativas,
    'aprov%': s.aprov_pct == null ? '-' : s.aprov_pct + '%',
    'chegou%(vs aprov.ant)': s.chegou_vs_aprov_anterior_pct == null ? '-' : s.chegou_vs_aprov_anterior_pct + '%',
  })));
}

(async () => {
  const who = await pool.query('SELECT current_database() db');
  console.log('DB:', who.rows[0].db, '| janela: desde 28/ago (limite do postback_logs)');
  print('CRÉDITOS — TUDO (desde 28/ago)', await creditFunnelReport(pool, {}));
  print('CRÉDITOS — 48h', await creditFunnelReport(pool, { sinceSql: "AND created_at > now() - interval '48 hours'" }));
  await pool.end();
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
