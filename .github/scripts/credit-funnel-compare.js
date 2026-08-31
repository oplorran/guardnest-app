#!/usr/bin/env node
// Compara o snapshot AO VIVO do funil de crédito contra o baseline versionado
// (antes do loader de pré-reveal) e imprime um resumo em Markdown — pensado pra
// ir direto no $GITHUB_STEP_SUMMARY do Actions. Read-only, sem dependências.
//
// uso: node credit-funnel-compare.js <live.json> <baseline.json>

const fs = require("fs");

function load(p) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    console.error(`erro lendo ${p}: ${e.message}`);
    process.exit(1);
  }
}

const [, , livePath, basePath] = process.argv;
if (!livePath || !basePath) {
  console.error("uso: node credit-funnel-compare.js <live.json> <baseline.json>");
  process.exit(1);
}

const live = load(livePath);
const base = load(basePath);

const liveSteps = (live.all_time && live.all_time.steps) || [];
const baseSteps = (base.all_time && base.all_time.steps) || [];

const byEtapa = (arr) => {
  const m = {};
  for (const s of arr) m[s.etapa] = s;
  return m;
};
const L = byEtapa(liveSteps);
const B = byEtapa(baseSteps);

const num = (v) => (v === null || v === undefined ? null : Number(v));
function delta(a, b) {
  const x = num(a), y = num(b);
  if (x === null || y === null) return "";
  const d = Math.round((x - y) * 10) / 10;
  const arrow = d > 0 ? "🟢 +" : d < 0 ? "🔴 " : "⚪ ";
  return ` (${arrow}${d})`;
}
const pct = (v) => (num(v) === null ? "—" : `${num(v)}%`);
const n = (v) => (num(v) === null ? "—" : String(num(v)));

const order = ["front (recarga)", "cu1", "cu2", "cu3", "cu4", "cu5", "cu6", "cu7"];
const out = [];

out.push("## 📊 Funil de créditos — ao vivo vs baseline (antes do loader)");
out.push("");
out.push(`- **Baseline:** ${base.captured_at || "?"} (commit do loader: 1c599257)`);
out.push(`- **Agora:** ${live.at || new Date().toISOString()}`);
out.push("");

// Destaques: as duas métricas que o loader + in-console upsell atacam.
const cu1L = L["cu1"] || {};
const cu1B = B["cu1"] || {};
out.push("### 🎯 Métricas-alvo (cu1)");
out.push("");
out.push("| Métrica | Baseline | Agora | Δ |");
out.push("|---|---|---|---|");
out.push(
  `| **Recarga→chega ao cu1** | ${pct(cu1B.chegou_vs_aprov_anterior_pct)} | ${pct(
    cu1L.chegou_vs_aprov_anterior_pct,
  )} |${delta(cu1L.chegou_vs_aprov_anterior_pct, cu1B.chegou_vs_aprov_anterior_pct)} |`,
);
out.push(
  `| Aprovação cu1 | ${pct(cu1B.aprov_pct)} | ${pct(cu1L.aprov_pct)} |${delta(
    cu1L.aprov_pct,
    cu1B.aprov_pct,
  )} |`,
);
out.push("");
out.push(
  "> ↑ **Recarga→chega ao cu1** subindo = loader/upsell recuperando quem recarregava e não voltava. " +
    "Aprovação cu1 é recusa de cartão/3DS (alvo do teste de preço/p2), não do loader.",
);
out.push("");

// Tabela completa por etapa.
out.push("### Etapas (all-time)");
out.push("");
out.push("| Etapa | Chegou (b→ao vivo) | Aprovado (b→ao vivo) | Aprov% (b→ao vivo) | Chegou/ant% (b→ao vivo) |");
out.push("|---|---|---|---|---|");
for (const et of order) {
  const l = L[et], b = B[et];
  if (!l && !b) continue;
  const lb = b || {}, ll = l || {};
  out.push(
    `| ${et} | ${n(lb.chegou)} → ${n(ll.chegou)} | ${n(lb.aprovado)} → ${n(ll.aprovado)} | ${pct(
      lb.aprov_pct,
    )} → ${pct(ll.aprov_pct)}${delta(ll.aprov_pct, lb.aprov_pct)} | ${pct(
      lb.chegou_vs_aprov_anterior_pct,
    )} → ${pct(ll.chegou_vs_aprov_anterior_pct)}${delta(
      ll.chegou_vs_aprov_anterior_pct,
      lb.chegou_vs_aprov_anterior_pct,
    )} |`,
  );
}
out.push("");

console.log(out.join("\n"));
