'use strict';
/**
 * Melhora a visualização domínio × produto nos painéis de afiliados.
 *
 * 1. Badges com ícones de canal (📱 WhatsApp, 📸 Instagram, 💰 Cash Club, etc.)
 * 2. Indicador de pixel+token (🟢 / ⚠️) no badge do domínio
 * 3. Tabs de domínio na seção de links com mini-badges de canal
 * 4. Mensagem "sem oferta" mais amigável com instrução
 * 5. Botão "⚙ Ofertas" sempre visível em domínios ativos (não só com pixel)
 */
const fs = require('fs');
const path = require('path');

const ARQUIVOS = [
  path.resolve(__dirname, '..', 'public', 'afiliados-paggins', 'index.html'),
  path.resolve(__dirname, '..', 'public', 'afiliados', 'index.html'),
];

let totalTrocas = 0;

function normaliza(html) { return html.replace(/\r\n/g, '\n'); }
function desnormaliza(html) { return html.replace(/\n/g, '\r\n'); }

function troca(html, busca, novo, label) {
  const idx = html.indexOf(busca);
  if (idx === -1) {
    console.log(`  ⚠️  NÃO ENCONTROU: ${label}`);
    return html;
  }
  const dupla = html.indexOf(busca, idx + busca.length);
  if (dupla !== -1) {
    console.log(`  ⚠️  DUPLICADO: ${label} (${html.split(busca).length - 1}x)`);
  }
  totalTrocas++;
  console.log(`  ✅  ${label}`);
  return html.slice(0, idx) + novo + html.slice(idx + busca.length);
}

function trocaTodos(html, busca, novo, label) {
  const partes = html.split(busca);
  if (partes.length === 1) {
    console.log(`  ⚠️  NÃO ENCONTROU: ${label}`);
    return html;
  }
  totalTrocas++;
  console.log(`  ✅  ${label} (${partes.length - 1}x)`);
  return partes.join(novo);
}

for (const arq of ARQUIVOS) {
  const nome = path.basename(path.dirname(arq)) + '/' + path.basename(arq);
  console.log(`\n=== ${nome} ===`);

  if (!fs.existsSync(arq)) {
    console.log('  Arquivo não existe, pulando.');
    continue;
  }

  let html = normaliza(fs.readFileSync(arq, 'utf8'));

  // ═══════════════════════════════════════════════════════════════════════
  // 1. CSS: melhorar badges de ofertas e adicionar novos estilos
  // ═══════════════════════════════════════════════════════════════════════

  html = troca(html,
    `.dom-ofertas{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 2px}
  .dom-ofertas .tag{font-size:11px;font-weight:600;border-radius:6px;padding:2px 8px;
    background:var(--info-bg);color:var(--info-txt);border:1px solid var(--info-line)}
  .dom-ofertas .tag.vazio{background:var(--warn-bg);color:var(--warn-txt);border-color:var(--warn-line);
    font-weight:500;font-style:italic}`,
    `.dom-ofertas{display:flex;flex-wrap:wrap;gap:5px;margin:6px 0 2px;align-items:center}
  .dom-ofertas .tag{font-size:11px;font-weight:600;border-radius:6px;padding:2px 8px;
    background:var(--info-bg);color:var(--info-txt);border:1px solid var(--info-line);
    display:inline-flex;align-items:center;gap:3px}
  .dom-ofertas .tag .ico{font-style:normal;font-size:12px}
  .dom-ofertas .tag.wa{background:var(--ok-bg);color:var(--ok-suave);border-color:var(--ok-line)}
  .dom-ofertas .tag.insta{background:rgba(232,62,186,.10);color:#e878cb;border-color:rgba(232,62,186,.30)}
  .dom-ofertas .tag.csc{background:rgba(227,179,65,.10);color:#e3b341;border-color:rgba(227,179,65,.30)}
  .dom-ofertas .tag.dfc{background:rgba(124,140,160,.10);color:#9daab8;border-color:rgba(124,140,160,.30)}
  .dom-ofertas .tag.tinder{background:rgba(240,82,104,.10);color:#f05268;border-color:rgba(240,82,104,.30)}
  .dom-ofertas .tag.vazio{background:var(--panel);color:var(--muted);border-color:var(--line);
    font-weight:500;font-style:italic;font-size:11px}
  .dom-ofertas .pix-status{font-size:10px;padding:2px 7px;border-radius:6px;font-weight:600;
    display:inline-flex;align-items:center;gap:3px}
  .dom-ofertas .pix-ok{background:var(--ok-bg);color:var(--ok-suave);border:1px solid var(--ok-line)}
  .dom-ofertas .pix-parcial{background:var(--warn-bg);color:var(--warn-txt);border:1px solid var(--warn-line)}
  .dom-ofertas .pix-sem{color:var(--muted);font-size:10px;font-style:italic}`,
    'CSS badges de ofertas'
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 2. CSS: mini-badges nos tabs de domínio (seção de links)
  // ═══════════════════════════════════════════════════════════════════════

  html = troca(html,
    `.alterna button small{display:block;margin-top:2px;font-size:12px;font-weight:500;word-break:break-all}`,
    `.alterna button small{display:block;margin-top:2px;font-size:12px;font-weight:500;word-break:break-all}
  .alterna button .tab-tags{display:flex;flex-wrap:wrap;gap:3px;margin-top:4px}
  .alterna button .tab-tags .mini{font-size:9px;font-weight:700;border-radius:4px;padding:1px 5px;
    background:rgba(255,255,255,.08);color:var(--muted);border:1px solid rgba(255,255,255,.06);
    display:inline-flex;align-items:center;gap:2px;line-height:1.3}
  .alterna button.on .tab-tags .mini{background:rgba(255,255,255,.12);color:inherit;border-color:rgba(255,255,255,.10)}
  .alterna button .tab-tags .mini.wa{color:var(--ok-suave)}
  .alterna button .tab-tags .mini.insta{color:#e878cb}
  .alterna button .tab-tags .mini.csc{color:#e3b341}
  .alterna button .tab-tags .mini.dfc{color:#9daab8}
  .alterna button .tab-tags .mini.tinder{color:#f05268}`,
    'CSS mini-badges nos tabs'
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 3. JS: pintaBadgesDeHost — badges com ícones de canal + pixel status
  // ═══════════════════════════════════════════════════════════════════════

  html = troca(html,
    `function pintaBadgesDeHost(container, host){
    container.innerHTML = "";
    var funis = PP_FUNIS || [];
    if (!funis.length) return;
    var encontrou = false;
    funis.forEach(function(f){
      var temAqui = f.codigos.some(function(c){ return PP_MAPA[c] === host; });
      if (temAqui){
        container.appendChild(el("span", "tag", f.label));
        encontrou = true;
      }
    });
    if (!encontrou){
      container.appendChild(el("span", "tag vazio", "Nenhuma oferta atribuída"));
    }
  }`,
    `var CANAL_META = {
    whatsapp: { ico: "📱", cls: "wa", short: "WhatsApp" },
    instagram: { ico: "📸", cls: "insta", short: "Instagram" },
    cashclub: { ico: "💰", cls: "csc", short: "Cash Club" },
    vireon: { ico: "📊", cls: "dfc", short: "Vireon" },
    tinder: { ico: "🔥", cls: "tinder", short: "Tinder" },
    outros: { ico: "📦", cls: "", short: "Outros" }
  };
  function canalDoFunil(key){
    if (!key) return CANAL_META.outros;
    if (key.indexOf("whatsapp") === 0) return CANAL_META.whatsapp;
    if (key.indexOf("insta") === 0) return CANAL_META.instagram;
    if (key === "cashclub") return CANAL_META.cashclub;
    if (key === "vireon") return CANAL_META.vireon;
    if (key.indexOf("tinder") === 0) return CANAL_META.tinder;
    return CANAL_META.outros;
  }
  function pintaBadgesDeHost(container, host){
    container.innerHTML = "";
    var funis = PP_FUNIS || [];
    if (!funis.length) return;
    var encontrou = false;
    funis.forEach(function(f){
      var temAqui = f.codigos.some(function(c){ return PP_MAPA[c] === host; });
      if (temAqui){
        var cm = canalDoFunil(f.key);
        var badge = el("span", "tag " + cm.cls);
        badge.appendChild(el("i", "ico", cm.ico));
        badge.appendChild(document.createTextNode(f.label));
        container.appendChild(badge);
        encontrou = true;
      }
    });
    // Pixel status indicator
    var domItem = container.closest(".dom-item");
    if (domItem){
      var pixInput = domItem.querySelector(".js-pixel");
      var tokSpan = domItem.querySelector(".tok");
      var temPixel = pixInput && String(pixInput.value || "").trim();
      var temToken = tokSpan && tokSpan.textContent && tokSpan.textContent.indexOf("salvo") !== -1;
      if (temPixel && temToken){
        container.appendChild(el("span", "pix-status pix-ok", "● Pixel + CAPI"));
      } else if (temPixel){
        container.appendChild(el("span", "pix-status pix-parcial", "● Pixel (sem CAPI)"));
      }
    }
    if (!encontrou){
      var msg = el("span", "tag vazio");
      msg.textContent = "Clique em ⚙ Ofertas para definir quais produtos usam este pixel";
      container.appendChild(msg);
    }
  }`,
    'JS pintaBadgesDeHost com ícones e pixel status'
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 4. JS: Botão "⚙ Ofertas" sempre visível em domínios ativos
  // ═══════════════════════════════════════════════════════════════════════

  html = troca(html,
    `      if (item.status === "ativo" && String(item.pixel_id || "").trim()){
        var ofe = el("button", "btn sec mini js-ofertas", "⚙ Ofertas");
        ofe.type = "button";
        ofe.setAttribute("data-host", item.host);
        acoes.appendChild(ofe);
      }`,
    `      if (item.status === "ativo"){
        var ofe = el("button", "btn sec mini js-ofertas", "⚙ Ofertas");
        ofe.type = "button";
        ofe.setAttribute("data-host", item.host);
        acoes.appendChild(ofe);
      }`,
    'JS botão Ofertas sempre visível em domínios ativos'
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 5. JS: dom-ofertas div sempre presente em domínios ativos
  // ═══════════════════════════════════════════════════════════════════════

  html = troca(html,
    `      if (item.status === "ativo" && String(item.pixel_id || "").trim()){
        var ofertas = el("div", "dom-ofertas");
        ofertas.setAttribute("data-host", item.host);
        linha.appendChild(ofertas);
      }`,
    `      if (item.status === "ativo"){
        var ofertas = el("div", "dom-ofertas");
        ofertas.setAttribute("data-host", item.host);
        linha.appendChild(ofertas);
      }`,
    'JS dom-ofertas div sempre presente'
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 6. JS: alternaBase — adicionar mini-badges de canal nos tabs
  // ═══════════════════════════════════════════════════════════════════════

  html = troca(html,
    `    function botao(id, titulo, url){
      var b = el("button", modo === id ? "on" : "");
      b.type = "button";
      b.setAttribute("aria-pressed", modo === id ? "true" : "false");
      b.appendChild(el("b", null, titulo));
      if (hostDe(url) !== titulo) b.appendChild(el("small", null, hostDe(url)));
      b.addEventListener("click", function(){
        if (modoBase() === id) return;
        gravaModo(id);
        aplicaBase();
        if (ULTIMA) renderFronts(ULTIMA.list, ULTIMA.pasted);
      });
      return b;
    }`,
    `    function tabTagsDe(host){
      var funis = PP_FUNIS || [];
      var tags = [];
      funis.forEach(function(f){
        if (f.key === "outros") return;
        var temAqui = f.codigos.some(function(c){ return PP_MAPA[c] === host; });
        if (temAqui){
          var cm = canalDoFunil(f.key);
          tags.push({ cls: cm.cls, label: cm.short });
        }
      });
      return tags;
    }
    function botao(id, titulo, url){
      var b = el("button", modo === id ? "on" : "");
      b.type = "button";
      b.setAttribute("aria-pressed", modo === id ? "true" : "false");
      b.appendChild(el("b", null, titulo));
      if (hostDe(url) !== titulo) b.appendChild(el("small", null, hostDe(url)));
      var host = hostDe(url);
      var tags = tabTagsDe(host);
      if (tags.length){
        var tagBox = el("div", "tab-tags");
        tags.forEach(function(t){
          tagBox.appendChild(el("span", "mini " + t.cls, t.label));
        });
        b.appendChild(tagBox);
      }
      b.addEventListener("click", function(){
        if (modoBase() === id) return;
        gravaModo(id);
        aplicaBase();
        if (ULTIMA) renderFronts(ULTIMA.list, ULTIMA.pasted);
      });
      return b;
    }`,
    'JS mini-badges nos tabs de domínio'
  );

  // ═══════════════════════════════════════════════════════════════════════
  // Gravar
  // ═══════════════════════════════════════════════════════════════════════

  fs.writeFileSync(arq, desnormaliza(html), 'utf8');
  console.log(`  💾 Gravado.`);
}

console.log(`\n✅ Total de trocas: ${totalTrocas}`);
