'use strict';
/**
 * Corrige a UX do modal de ofertas por domínio nos painéis de afiliados.
 *
 * 1. Botão fechar (×), Cancelar, ESC e clique fora para fechar o modal
 * 2. Badges nos cards de domínio mostrando ofertas atribuídas
 * 3. Seletor de domínio no modal quando há >1 ativo com pixel
 * 4. Botão "⚙ Ofertas" por domínio no card
 */
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const AFL = path.join(RAIZ, 'backend', 'public', 'afiliados', 'index.html');
const PG  = path.join(RAIZ, 'backend', 'public', 'afiliados-paggins', 'index.html');

let erros = 0;

function troca(txt, de, para, label) {
  if (!txt.includes(de)) { console.error('NOT FOUND: ' + label + '\n---\n' + de.slice(0, 300) + '\n---'); erros++; return txt; }
  const n = txt.split(de).length - 1;
  if (n !== 1) { console.error(n + ' MATCHES (expected 1): ' + label); erros++; return txt; }
  console.log('  OK ' + label);
  return txt.replace(de, para);
}

function trocaFn(txt, funcName, novaFn, label) {
  const searchStr = 'function ' + funcName + '(';
  const idx = txt.indexOf(searchStr);
  if (idx < 0) { console.error('FUNCTION NOT FOUND: ' + label); erros++; return txt; }
  if (txt.indexOf(searchStr, idx + 1) >= 0) { console.error('MULTIPLE FUNCTIONS: ' + label); erros++; return txt; }
  const braceIdx = txt.indexOf('{', idx);
  if (braceIdx < 0 || braceIdx > idx + 200) { console.error('NO OPENING BRACE: ' + label); erros++; return txt; }
  let depth = 0, end = -1;
  for (let i = braceIdx; i < txt.length; i++) {
    if (txt[i] === '{') depth++;
    else if (txt[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) { console.error('NO CLOSING BRACE: ' + label); erros++; return txt; }
  let lineStart = idx;
  while (lineStart > 0 && txt[lineStart - 1] !== '\n') lineStart--;
  console.log('  OK ' + label + ' (' + (end - lineStart) + ' chars replaced)');
  return txt.slice(0, lineStart) + novaFn + txt.slice(end);
}

// ═══════════════════════════════════════════════════════════
//  BLOCOS NOVOS COMPARTILHADOS
// ═══════════════════════════════════════════════════════════

const JS_NEW_FUNCTIONS = `
  function pintaBadgesDeHost(container, host){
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
  }

  function pintaBadgesTodos(){
    document.querySelectorAll(".dom-ofertas[data-host]").forEach(function(div){
      pintaBadgesDeHost(div, div.getAttribute("data-host"));
    });
  }

  function renderPopupCorpo(host){
    var funis = PP_FUNIS || [];
    var corpo = document.getElementById("ppCorpo");
    corpo.innerHTML = "";
    document.getElementById("ppMsg").textContent = "";
    document.getElementById("ppTitulo").textContent = "Ofertas em " + host;
    document.getElementById("ppDesc").textContent =
      "Marque as ofertas que você anuncia neste domínio. Todos os produtos da oferta marcada passam a usar o pixel deste domínio.";
    var principais = funis.filter(function(f){ return f.key !== "outros"; });
    var outros = funis.filter(function(f){ return f.key === "outros"; });
    function grupo(titulo, lista){
      if (!lista.length) return;
      corpo.appendChild(el("div", "pp-grupo", titulo));
      lista.forEach(function(f){
        var linha = el("div", "pp-item");
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.id = "pp_funil_" + f.key;
        cb.value = f.key;
        cb.checked = f.codigos.some(function(c){ return PP_MAPA[c] === host; });
        var lab = document.createElement("label");
        lab.htmlFor = cb.id;
        var rotulo = f.key === "outros" ? "Créditos e produtos avulsos" : f.label;
        lab.appendChild(document.createTextNode(rotulo));
        lab.appendChild(el("span", "pp-cod",
          f.codigos.length + (f.codigos.length > 1 ? " códigos" : " código")
          + (f.vendas ? " · " + f.vendas + " vendas" : "")));
        var emOutro = {};
        f.codigos.forEach(function(c){
          if (PP_MAPA[c] && PP_MAPA[c] !== host) emOutro[PP_MAPA[c]] = true;
        });
        Object.keys(emOutro).forEach(function(h){
          lab.appendChild(el("span", "pp-aviso",
            "Parte desta oferta está em " + h + " — marcar aqui move para " + host));
        });
        linha.appendChild(cb);
        linha.appendChild(lab);
        corpo.appendChild(linha);
      });
    }
    grupo("Ofertas por funil", principais);
    grupo("Créditos e avulsos", outros);
  }
`;

const JS_NEW_HANDLERS = `
  document.getElementById("ppFechar").addEventListener("click", fechaPopupProdutos);
  document.getElementById("ppCancelar").addEventListener("click", fechaPopupProdutos);
  document.addEventListener("keydown", function(e){
    if (e.key === "Escape" && !document.getElementById("ppOverlay").classList.contains("hidden")){
      fechaPopupProdutos();
    }
  });
  document.getElementById("ppOverlay").addEventListener("mousedown", function(e){
    if (e.target === this) fechaPopupProdutos();
  });
  document.getElementById("ppSel").addEventListener("change", function(){
    PP_HOST = this.value;
    renderPopupCorpo(PP_HOST);
  });
`;

const ABRE_NEW_AFL = `  function abrePopupPendente(d, forcar, hostAlvo){
    if (!d || d.ok === false) return;
    var ativos = dominiosDe(d).filter(function(x){
      return x.status === "ativo" && String(x.pixel_id || "").trim();
    });
    if (!ativos.length) return;
    var host;
    if (hostAlvo) host = hostAlvo;
    else if (!forcar){
      var pendentes = ppPendentes(d);
      if (!pendentes.length) return;
      host = pendentes[0].host;
    } else {
      host = ativos[0].host;
    }
    PP_HOST = host;
    if (d && d.produtos_pixel) PP_MAPA = d.produtos_pixel;
    carregaCatalogo().then(function(funis){
      if (!funis.length){ fechaPopupProdutos(); return; }
      var sel = document.getElementById("ppSel");
      if (ativos.length > 1){
        sel.innerHTML = "";
        ativos.forEach(function(a){
          var opt = document.createElement("option");
          opt.value = a.host;
          opt.textContent = a.host;
          if (a.host === host) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.classList.remove("hidden");
      } else {
        sel.classList.add("hidden");
      }
      renderPopupCorpo(host);
      document.getElementById("ppOverlay").classList.remove("hidden");
      pintaBadgesTodos();
    }).catch(function(){ fechaPopupProdutos(); });
  }`;

const ABRE_NEW_PG = `  function abrePopupPendente(d, forcar, hostAlvo){
    if (!d || d.ok === false) return;
    if (PP_ABERTO && !hostAlvo && !forcar) return;
    var ativos = dominiosDe(d).filter(function(x){
      return x.status === "ativo" && String(x.pixel_id || "").trim();
    });
    if (!ativos.length) return;
    var host;
    if (hostAlvo) host = hostAlvo;
    else if (!forcar){
      var pendentes = ppPendentes(d);
      if (!pendentes.length) return;
      host = pendentes[0].host;
    } else {
      host = ativos[0].host;
    }
    PP_HOST = host;
    if (d && d.produtos_pixel) PP_MAPA = d.produtos_pixel;
    carregaCatalogo().then(function(funis){
      if (!funis.length){ fechaPopupProdutos(); return; }
      PP_ABERTO = true;
      var sel = document.getElementById("ppSel");
      if (ativos.length > 1){
        sel.innerHTML = "";
        ativos.forEach(function(a){
          var opt = document.createElement("option");
          opt.value = a.host;
          opt.textContent = a.host;
          if (a.host === host) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.classList.remove("hidden");
      } else {
        sel.classList.add("hidden");
      }
      renderPopupCorpo(host);
      document.getElementById("ppOverlay").classList.remove("hidden");
      pintaBadgesTodos();
    }).catch(function(){ fechaPopupProdutos(); });
  }`;

// ═══════════════════════════════════════════════════════════
//  AFILIADOS
// ═══════════════════════════════════════════════════════════
function aplicarAfiliados() {
  const crlf = fs.readFileSync(AFL, 'utf8').includes('\r\n');
  let t = fs.readFileSync(AFL, 'utf8').replace(/\r\n/g, '\n');
  console.log('\n=== afiliados/index.html ===' + (crlf ? ' (CRLF)' : ''));

  // 1. CSS: pp-topo — position:relative + padding-right para o botão ×
  t = troca(t,
    '.pp-topo{padding:16px 18px 12px;border-bottom:1px solid var(--line)}',
    '.pp-topo{position:relative;padding:16px 40px 12px 18px;border-bottom:1px solid var(--line)}',
    'css pp-topo');

  // 2. CSS: novas regras depois de .pp-roda .pp-msg
  t = troca(t,
    '  .pp-roda .pp-msg{font-size:12px;color:var(--muted);flex:1}\n  .foot{',
    `  .pp-roda .pp-msg{font-size:12px;color:var(--muted);flex:1}
  .pp-roda .btn.sec{flex:none;min-width:auto}
  .pp-fechar{position:absolute;top:12px;right:14px;background:none;border:0;font-size:22px;
    line-height:1;color:var(--muted);cursor:pointer;padding:4px 6px;border-radius:6px}
  .pp-fechar:hover{color:var(--txt);background:var(--hover)}
  .pp-sel{margin:10px 0 0;width:100%;padding:8px 10px;font-size:14px;background:var(--field);
    border:1px solid var(--line);color:var(--txt);border-radius:10px;font-family:inherit}
  .pp-sel.hidden{display:none}
  .dom-ofertas{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 2px}
  .dom-ofertas .tag{font-size:11px;font-weight:600;border-radius:6px;padding:2px 8px;
    background:var(--info-bg);color:var(--info-txt);border:1px solid var(--info-line)}
  .dom-ofertas .tag.vazio{background:var(--warn-bg);color:var(--warn-txt);border-color:var(--warn-line);
    font-weight:500;font-style:italic}
  .foot{`,
    'css new rules');

  // 3. HTML: modal com botão fechar, seletor de domínio e botão cancelar
  t = troca(t,
    `    <div class="pp-caixa">
      <div class="pp-topo">
        <h3 id="ppTitulo">Quais produtos rodam neste domínio?</h3>
        <p id="ppDesc"></p>
      </div>
      <div class="pp-corpo" id="ppCorpo"></div>
      <div class="pp-roda">
        <span class="pp-msg" id="ppMsg"></span>
        <button class="btn" id="ppSalvar" type="button">Salvar</button>
      </div>
    </div>`,
    `    <div class="pp-caixa">
      <div class="pp-topo">
        <button class="pp-fechar" id="ppFechar" type="button" aria-label="Fechar">&times;</button>
        <h3 id="ppTitulo">Ofertas deste domínio</h3>
        <p id="ppDesc"></p>
        <select class="pp-sel hidden" id="ppSel" aria-label="Domínio"></select>
      </div>
      <div class="pp-corpo" id="ppCorpo"></div>
      <div class="pp-roda">
        <span class="pp-msg" id="ppMsg"></span>
        <button class="btn sec" id="ppCancelar" type="button">Cancelar</button>
        <button class="btn" id="ppSalvar" type="button">Salvar</button>
      </div>
    </div>`,
    'html modal');

  // 4. pintaDominioForm: setar PP_MAPA antes de pintar + carregar catálogo para badges
  t = troca(t,
    `    var itens = dominiosDe(d);
    pintaListaDominios(itens);
    pintaChecagem(d.checagem ? d : null);`,
    `    var itens = dominiosDe(d);
    if (d && d.produtos_pixel) PP_MAPA = d.produtos_pixel;
    pintaListaDominios(itens);
    if (!PP_FUNIS) carregaCatalogo().then(function(){ pintaBadgesTodos(); });
    else pintaBadgesTodos();
    pintaChecagem(d.checagem ? d : null);`,
    'pintaDominioForm mapa+catalog');

  // 5a. pintaListaDominios: data-host no dom-item
  t = troca(t,
    '      var linha = el("div", "dom-item");\n      var topo = el("div", "topo");\n      topo.appendChild(el("div", "host", item.host));',
    '      var linha = el("div", "dom-item");\n      linha.setAttribute("data-host", item.host);\n      var topo = el("div", "topo");\n      topo.appendChild(el("div", "host", item.host));',
    'pintaListaDominios data-host');

  // 5b. pintaListaDominios: botão Ofertas antes do botão Verificar
  t = troca(t,
    `      var acoes = el("div", "acoes");
      if (item.status !== "ativo"){
        var ver = el("button", "btn sec mini js-ver", "Verificar");`,
    `      var acoes = el("div", "acoes");
      if (item.status === "ativo" && String(item.pixel_id || "").trim()){
        var ofe = el("button", "btn sec mini js-ofertas", "⚙ Ofertas");
        ofe.type = "button";
        ofe.setAttribute("data-host", item.host);
        acoes.appendChild(ofe);
      }
      if (item.status !== "ativo"){
        var ver = el("button", "btn sec mini js-ver", "Verificar");`,
    'pintaListaDominios ofertas btn');

  // 5c. pintaListaDominios: div de badges após topo, antes de pix
  t = troca(t,
    `      topo.appendChild(acoes);
      linha.appendChild(topo);
      var pix = el("div", "dom-pixel");
      var campo = document.createElement("input");
      campo.type = "text";
      campo.className = "js-pixel";`,
    `      topo.appendChild(acoes);
      linha.appendChild(topo);
      if (item.status === "ativo" && String(item.pixel_id || "").trim()){
        var ofertas = el("div", "dom-ofertas");
        ofertas.setAttribute("data-host", item.host);
        linha.appendChild(ofertas);
      }
      var pix = el("div", "dom-pixel");
      var campo = document.createElement("input");
      campo.type = "text";
      campo.className = "js-pixel";`,
    'pintaListaDominios badges div');

  // 6. Novas funções após fechaPopupProdutos
  t = troca(t,
    `  function fechaPopupProdutos(){
    document.getElementById("ppOverlay").classList.add("hidden");
  }

  function ppPendentes(d){`,
    `  function fechaPopupProdutos(){
    document.getElementById("ppOverlay").classList.add("hidden");
  }
${JS_NEW_FUNCTIONS}
  function ppPendentes(d){`,
    'add new functions');

  // 7. Substituir abrePopupPendente
  t = trocaFn(t, 'abrePopupPendente', ABRE_NEW_AFL, 'abrePopupPendente');

  // 8. ppSalvar: atualizar badges após salvar
  t = troca(t,
    `      PP_MAPA = (d && d.mapa) || {};
      // Próximo domínio pendente, se houver.
      postaDominio({}).then(function(nd){
        var pendentes = ppPendentes(nd);
        if (pendentes.length) abrePopupPendente(nd);
        else fechaPopupProdutos();
      }).catch(function(){ fechaPopupProdutos(); });`,
    `      PP_MAPA = (d && d.mapa) || {};
      pintaBadgesTodos();
      postaDominio({}).then(function(nd){
        if (nd && nd.produtos_pixel) PP_MAPA = nd.produtos_pixel;
        pintaBadgesTodos();
        var pendentes = ppPendentes(nd);
        if (pendentes.length) abrePopupPendente(nd);
        else fechaPopupProdutos();
      }).catch(function(){ fechaPopupProdutos(); });`,
    'ppSalvar badges');

  // 9. Novos handlers após dominioOfertas
  t = troca(t,
    `  document.getElementById("dominioOfertas").addEventListener("click", function(){
    postaDominio({}).then(function(d){ abrePopupPendente(d, true); }).catch(function(){});
  });

  var PLATAFORMA = "perfectpay";`,
    `  document.getElementById("dominioOfertas").addEventListener("click", function(){
    postaDominio({}).then(function(d){ abrePopupPendente(d, true); }).catch(function(){});
  });
${JS_NEW_HANDLERS}
  var PLATAFORMA = "perfectpay";`,
    'add new handlers');

  // 10. dominioLista: handler para js-ofertas
  t = troca(t,
    `    if (b.classList.contains("js-ver")){
      box.className = "checagem espera";
      box.textContent = "Consultando o DNS público…";`,
    `    if (b.classList.contains("js-ofertas")){
      postaDominio({}).then(function(d){ abrePopupPendente(d, true, host); }).catch(function(){});
      return;
    }
    if (b.classList.contains("js-ver")){
      box.className = "checagem espera";
      box.textContent = "Consultando o DNS público…";`,
    'dominioLista js-ofertas');

  if (crlf) t = t.replace(/\n/g, '\r\n');
  fs.writeFileSync(AFL, t, 'utf8');
  console.log('  SAVED');
}

// ═══════════════════════════════════════════════════════════
//  AFILIADOS-PAGGINS
// ═══════════════════════════════════════════════════════════
function aplicarPaggins() {
  const crlf = fs.readFileSync(PG, 'utf8').includes('\r\n');
  let t = fs.readFileSync(PG, 'utf8').replace(/\r\n/g, '\n');
  console.log('\n=== afiliados-paggins/index.html ===' + (crlf ? ' (CRLF)' : ''));

  // 1. CSS pp-topo
  t = troca(t,
    '.pp-topo{padding:16px 18px 12px;border-bottom:1px solid var(--line)}',
    '.pp-topo{position:relative;padding:16px 40px 12px 18px;border-bottom:1px solid var(--line)}',
    'css pp-topo');

  // 2. CSS novas regras
  t = troca(t,
    '  .pp-roda .pp-msg{font-size:12px;color:var(--muted);flex:1}\n  .foot{',
    `  .pp-roda .pp-msg{font-size:12px;color:var(--muted);flex:1}
  .pp-roda .btn.sec{flex:none;min-width:auto}
  .pp-fechar{position:absolute;top:12px;right:14px;background:none;border:0;font-size:22px;
    line-height:1;color:var(--muted);cursor:pointer;padding:4px 6px;border-radius:6px}
  .pp-fechar:hover{color:var(--txt);background:var(--hover)}
  .pp-sel{margin:10px 0 0;width:100%;padding:8px 10px;font-size:14px;background:var(--field);
    border:1px solid var(--line);color:var(--txt);border-radius:10px;font-family:inherit}
  .pp-sel.hidden{display:none}
  .dom-ofertas{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 2px}
  .dom-ofertas .tag{font-size:11px;font-weight:600;border-radius:6px;padding:2px 8px;
    background:var(--info-bg);color:var(--info-txt);border:1px solid var(--info-line)}
  .dom-ofertas .tag.vazio{background:var(--warn-bg);color:var(--warn-txt);border-color:var(--warn-line);
    font-weight:500;font-style:italic}
  .foot{`,
    'css new rules');

  // 3. HTML modal
  t = troca(t,
    `    <div class="pp-caixa">
      <div class="pp-topo">
        <h3 id="ppTitulo">Quais produtos rodam neste domínio?</h3>
        <p id="ppDesc"></p>
      </div>
      <div class="pp-corpo" id="ppCorpo"></div>
      <div class="pp-roda">
        <span class="pp-msg" id="ppMsg"></span>
        <button class="btn" id="ppSalvar" type="button">Salvar</button>
      </div>
    </div>`,
    `    <div class="pp-caixa">
      <div class="pp-topo">
        <button class="pp-fechar" id="ppFechar" type="button" aria-label="Fechar">&times;</button>
        <h3 id="ppTitulo">Ofertas deste domínio</h3>
        <p id="ppDesc"></p>
        <select class="pp-sel hidden" id="ppSel" aria-label="Domínio"></select>
      </div>
      <div class="pp-corpo" id="ppCorpo"></div>
      <div class="pp-roda">
        <span class="pp-msg" id="ppMsg"></span>
        <button class="btn sec" id="ppCancelar" type="button">Cancelar</button>
        <button class="btn" id="ppSalvar" type="button">Salvar</button>
      </div>
    </div>`,
    'html modal');

  // 4. pintaDominioForm: setar PP_MAPA + catálogo
  t = troca(t,
    `    var itens = dominiosDe(d);
    pintaListaDominios(itens);
    pintaChecagem(d.checagem ? d : null);`,
    `    var itens = dominiosDe(d);
    if (d && d.produtos_pixel) PP_MAPA = d.produtos_pixel;
    pintaListaDominios(itens);
    if (!PP_FUNIS) carregaCatalogo().then(function(){ pintaBadgesTodos(); });
    else pintaBadgesTodos();
    pintaChecagem(d.checagem ? d : null);`,
    'pintaDominioForm mapa+catalog');

  // 5a. pintaListaDominios: data-host
  t = troca(t,
    '      var linha = el("div", "dom-item");\n      var topo = el("div", "topo");\n      topo.appendChild(el("div", "host", item.host));',
    '      var linha = el("div", "dom-item");\n      linha.setAttribute("data-host", item.host);\n      var topo = el("div", "topo");\n      topo.appendChild(el("div", "host", item.host));',
    'pintaListaDominios data-host');

  // 5b. pintaListaDominios: botão Ofertas
  t = troca(t,
    `      var acoes = el("div", "acoes");
      if (item.status !== "ativo"){
        var ver = el("button", "btn sec mini js-ver", "Verificar");`,
    `      var acoes = el("div", "acoes");
      if (item.status === "ativo" && String(item.pixel_id || "").trim()){
        var ofe = el("button", "btn sec mini js-ofertas", "⚙ Ofertas");
        ofe.type = "button";
        ofe.setAttribute("data-host", item.host);
        acoes.appendChild(ofe);
      }
      if (item.status !== "ativo"){
        var ver = el("button", "btn sec mini js-ver", "Verificar");`,
    'pintaListaDominios ofertas btn');

  // 5c. pintaListaDominios: div de badges
  t = troca(t,
    `      topo.appendChild(acoes);
      linha.appendChild(topo);
      var pix = el("div", "dom-pixel");
      var campo = document.createElement("input");
      campo.type = "text";
      campo.className = "js-pixel";`,
    `      topo.appendChild(acoes);
      linha.appendChild(topo);
      if (item.status === "ativo" && String(item.pixel_id || "").trim()){
        var ofertas = el("div", "dom-ofertas");
        ofertas.setAttribute("data-host", item.host);
        linha.appendChild(ofertas);
      }
      var pix = el("div", "dom-pixel");
      var campo = document.createElement("input");
      campo.type = "text";
      campo.className = "js-pixel";`,
    'pintaListaDominios badges div');

  // 6. Novas funções após fechaPopupProdutos (versão paggins com PP_ABERTO)
  t = troca(t,
    `  function fechaPopupProdutos(){
    PP_ABERTO = false;
    document.getElementById("ppOverlay").classList.add("hidden");
  }

  function ppPendentes(d){`,
    `  function fechaPopupProdutos(){
    PP_ABERTO = false;
    document.getElementById("ppOverlay").classList.add("hidden");
  }
${JS_NEW_FUNCTIONS}
  function ppPendentes(d){`,
    'add new functions');

  // 7. Substituir abrePopupPendente (versão paggins com PP_ABERTO)
  t = trocaFn(t, 'abrePopupPendente', ABRE_NEW_PG, 'abrePopupPendente');

  // 8. ppSalvar: atualizar badges após salvar (versão paggins com PP_ABERTO)
  t = troca(t,
    `      PP_MAPA = (d && d.mapa) || {};
      PP_ABERTO = false;
      postaDominio({}).then(function(nd){
        var pendentes = ppPendentes(nd);
        if (pendentes.length) abrePopupPendente(nd);
        else fechaPopupProdutos();
      }).catch(function(){ fechaPopupProdutos(); });`,
    `      PP_MAPA = (d && d.mapa) || {};
      PP_ABERTO = false;
      pintaBadgesTodos();
      postaDominio({}).then(function(nd){
        if (nd && nd.produtos_pixel) PP_MAPA = nd.produtos_pixel;
        pintaBadgesTodos();
        var pendentes = ppPendentes(nd);
        if (pendentes.length) abrePopupPendente(nd);
        else fechaPopupProdutos();
      }).catch(function(){ fechaPopupProdutos(); });`,
    'ppSalvar badges');

  // 9. Novos handlers após dominioOfertas
  t = troca(t,
    `  document.getElementById("dominioOfertas").addEventListener("click", function(){
    postaDominio({}).then(function(d){ abrePopupPendente(d, true); }).catch(function(){});
  });

  var PLATAFORMA = "paggins";`,
    `  document.getElementById("dominioOfertas").addEventListener("click", function(){
    postaDominio({}).then(function(d){ abrePopupPendente(d, true); }).catch(function(){});
  });
${JS_NEW_HANDLERS}
  var PLATAFORMA = "paggins";`,
    'add new handlers');

  // 10. dominioLista: handler para js-ofertas
  t = troca(t,
    `    if (b.classList.contains("js-ver")){
      box.className = "checagem espera";
      box.textContent = "Consultando o DNS público…";`,
    `    if (b.classList.contains("js-ofertas")){
      postaDominio({}).then(function(d){ abrePopupPendente(d, true, host); }).catch(function(){});
      return;
    }
    if (b.classList.contains("js-ver")){
      box.className = "checagem espera";
      box.textContent = "Consultando o DNS público…";`,
    'dominioLista js-ofertas');

  if (crlf) t = t.replace(/\n/g, '\r\n');
  fs.writeFileSync(PG, t, 'utf8');
  console.log('  SAVED');
}

// ═══════════════════════════════════════════════════════════
//  EXECUÇÃO
// ═══════════════════════════════════════════════════════════
try {
  aplicarAfiliados();
  aplicarPaggins();
  if (erros) {
    console.error('\n✗ ' + erros + ' erro(s). Revise manualmente.');
    process.exit(1);
  }
  console.log('\n✓ Ambos os arquivos atualizados sem erros.');
} catch (e) {
  console.error('\nFATAL: ' + e.message);
  process.exit(1);
}
