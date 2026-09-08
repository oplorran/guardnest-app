(function () {
  function __pa() {
    var el = document.getElementById("qbx");
    if (el) el.style.display = "block";
    var next = document.body.getAttribute("data-next") || "../thankyou/";
    var links = document.querySelectorAll(".decline-link");
    for (var i = 0; i < links.length; i++) links[i].href = next;
  }
  function __pb() {
    localStorage.setItem("_qb", "1");
    var pe = document.getElementById("qbx");
    if (pe) pe.style.display = "none";
    var buy = document.querySelector(".btn-mega");
    var buyHref = buy ? buy.href : "";
    var links = document.querySelectorAll(".decline-link");
    for (var i = 0; i < links.length; i++) {
      if (buyHref) links[i].href = buyHref;
    }
  }
  // --- Buyer signals + CTA unlock, shared by the gate and the decision below. ---
  // A ppayId in the URL means a PerfectPay sale COMPLETED. But only a
  // CONSOLE-ORIGIN buyer may see the price-less (black) page: they went through
  // the console → /api/recharge, which is the ONLY path that creates a
  // zapspy_recharges row for this sale. A DIRECT checkout buyer (including
  // PerfectPay reviewers who open the raw checkout link) has no such row, so the
  // server never confirms them and they stay on the priced (white) page — this
  // keeps the black mechanism hidden from anyone buying outside the console.
  // While the server verdict is pending we hold a NEUTRAL state (price hidden +
  // decline points to the next step, NOT buy) so neither version is exposed early.
  var __q = new URLSearchParams(window.location.search);
  var __ppay = __q.get("ppayId") || __q.get("ppayid") || "";
  var __ppayOk = /^PP[A-Z0-9]{10,}$/i.test(__ppay);
  var __pending = __ppayOk && localStorage.getItem("_qb") !== "1";
  var __resolved = false;
  function __unlock() {
    var acts = document.getElementById("acts");
    if (acts) acts.classList.remove("is-locked");
  }

  // --- Instrumentação preto/branco -------------------------------------------
  // O tracker (upsell-tracking.js) carrega DEPOIS deste script, então não dá pra
  // chamar direto no load: fazemos um poll curto até window.UpsellTracker existir.
  // Dispara UMA vez por sessão o estado final resolvido — black = preço escondido
  // (console casou), white = preço visível (não casou / recusa real). Sem isto
  // ficávamos cegos ao cloaking: só víamos view/cta_visible/accepted e não dava
  // pra saber quantos compradores de console de fato viam o preço. Filtrar por
  // page cu1 dá o split real de primeiro toque.
  var __modeSent = false;
  function __trackMode(state) {
    if (__modeSent) return; __modeSent = true;
    var meta = { cuMode: state, hasPpay: __ppayOk ? 1 : 0 };
    var tries = 0;
    (function go() {
      try {
        if (window.UpsellTracker && typeof window.UpsellTracker.track === "function") {
          window.UpsellTracker.track("upsell_mode_" + state, meta);
          return;
        }
      } catch (e) {}
      if (tries++ < 20) setTimeout(go, 150);
    })();
  }

  // --- Pre-reveal loader overlay ---------------------------------------------
  // Cobre a copy+botões enquanto o servidor resolve preto/branco (corrida do
  // webhook). Some no instante da resolução, com PISO (parece intencional) e
  // TETO suave (nunca prende o comprador). Enquadra como fulfillment e garante
  // que, ao revelar, o botão de 1-toque JÁ esteja vivo. Degrada em silêncio se
  // o overlay não existir (HTML antigo em cache).
  var __loadEl = document.getElementById("cuLoad");
  var __loadStart = Date.now();
  var __loadHidden = false;
  var LOAD_MIN = 1400; // piso visível (ms)
  var LOAD_MAX = 9000; // teto: cobre ~p95 (9,4s); a cauda rara segue o fluxo atual
  function __loadSteps() {
    return __loadEl ? __loadEl.querySelectorAll(".cu-load-steps li") : [];
  }
  function __loadAnimate() {
    if (!__loadEl) return;
    var s = __loadSteps();
    if (s[0]) s[0].className = "active";
    setTimeout(function () {
      if (__loadHidden) return;
      if (s[0]) s[0].className = "done";
      if (s[1]) s[1].className = "active";
    }, 550);
    setTimeout(function () {
      if (__loadHidden) return;
      if (s[1]) s[1].className = "done";
      if (s[2]) s[2].className = "active";
    }, 1200);
  }
  function __loadDone() {
    if (__loadHidden || !__loadEl) return;
    __loadHidden = true;
    var s = __loadSteps();
    for (var i = 0; i < s.length; i++) s[i].className = "done";
    var bar = __loadEl.querySelector(".cu-load-bar");
    if (bar) bar.className = "cu-load-bar full";
    var title = document.getElementById("cuLoadTitle");
    if (title && title.getAttribute("data-ready")) {
      title.textContent = title.getAttribute("data-ready");
    }
    setTimeout(function () { __loadEl.classList.add("is-done"); }, 260);
  }
  function __loadReveal(min) {
    var elapsed = Date.now() - __loadStart;
    setTimeout(__loadDone, Math.max(0, (min || 0) - elapsed));
  }
  function __loadHideNow() {
    // Sem loader (tráfego frio/sem venda): esconde instantâneo, sem fade.
    if (!__loadEl) return;
    __loadHidden = true;
    __loadEl.style.transition = "none";
    __loadEl.classList.add("is-done");
  }
  // --- CTA breath gate: micro-pausa (quase imperceptível) só para não disparar
  // cobranças em cadeia rápido demais e ser recusado pelo processador. Não muda
  // para onde os links apontam. Reduzido para ~700ms: botões ficam clicáveis
  // quase de imediato (antes eram 2500ms, que travava demais). ---
  (function gate() {
    var acts = document.getElementById("acts");
    if (!acts) return;
    var fill = document.getElementById("gateFill");
    var MS = 700;
    if (fill) {
      fill.style.transitionDuration = MS + "ms";
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          fill.style.width = "100%";
        });
      });
    }
    // Destrava SEMPRE após MS, inclusive com venda pendente. Antes o pending
    // segurava o CTA travado até o poll resolver (até 42s de espera), e metade
    // dos compradores saía ANTES do botão aparecer — medido: view >> cta_visible
    // no CU1, contra ~85% de ação no upsell do funil (que nunca trava o CTA).
    // O poll segue no fundo e só troca preço/recusa; o botão de compra já vive.
    setTimeout(__unlock, MS);
  })();

  // --- Social proof: jitter the count on load and tick up slowly so the
  // number feels live instead of a hardcoded string. ---
  (function socialLive() {
    var els = document.querySelectorAll(".scount");
    for (var i = 0; i < els.length; i++) {
      (function (el) {
        var base = parseInt(el.getAttribute("data-base"), 10);
        if (!base) return;
        var span = Math.max(3, Math.round(base * 0.015));
        var val = base + (Math.floor(Math.random() * (span * 2 + 1)) - span);
        if (val < 1) val = base;
        el.textContent = String(val);
        setInterval(
          function () {
            if (Math.random() < 0.45) {
              val += 1;
              el.textContent = String(val);
            }
          },
          9000 + Math.floor(Math.random() * 6000),
        );
      })(els[i]);
    }
  })();

  // --- Countdown seal: urgency without revealing chain length. ---
  (function countdown() {
    var el = document.getElementById("cdown");
    if (!el) return;
    // Start somewhere between 4:30 and 4:59 so the seal feels live, not scripted.
    var left = 4 * 60 + 30 + Math.floor(Math.random() * 30);
    (function tick() {
      var m = Math.floor(left / 60);
      var s = left % 60;
      el.textContent = (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
      if (left > 0) {
        left--;
        setTimeout(tick, 1000);
      }
    })();
  })();

  if (localStorage.getItem("_qb") === "1") {
    // Already a proven console buyer earlier in this chain → stay black.
    // Sem corrida de webhook aqui: loader curto só para dar um "beat" de
    // fulfillment e o respiro anti-recusa em cadeia.
    __pb();
    __unlock();
    __loadAnimate();
    __loadReveal(800);
    __trackMode("black");
  } else if (__pending) {
    // Potential buyer (a PerfectPay sale is in the URL). Hold NEUTRAL — price
    // hidden, decline → next step (NOT buy), CTA locked — and ask the server who
    // this is. Commit to BLACK only if it confirms a console-origin recharge;
    // otherwise reveal the price (WHITE) after the window. A direct-checkout
    // buyer never matches, so they always land on white.
    (function () {
      var next = document.body.getAttribute("data-next") || "../thankyou/";
      var links = document.querySelectorAll(".decline-link");
      for (var i = 0; i < links.length; i++) links[i].href = next; // neutral
      // Cobre a resolução com o loader. Se estourar o teto (cauda >p95), revela
      // o estado atual (neutro, CTA travado) — exatamente o fluxo de hoje — e o
      // polling segue até flipar pra preto/branco (≤42s) e destravar.
      __loadAnimate();
      // Revela num piso fixo curto (LOAD_MIN ~1,4s), DESACOPLADO do poll. Antes
      // cobria a tela até LOAD_MAX (9s) e, junto com o CTA travado, era o que
      // fazia a pessoa desistir na espera. O botão de compra já está vivo pelo
      // gate; o poll segue no fundo e vira branco/preto quando o console casar.
      __loadReveal(LOAD_MIN);
      var zsEmail = __q.get("email") || __q.get("e") || localStorage.getItem("userEmail") || "";
      var zsMtz = __q.get("venda") || __q.get("transacao") || "";
      if (zsMtz === "0") zsMtz = "";
      var ZS_API = window.ZAPSPY_API_URL || "https://go.zappdetect.com";
      var zsUrl = ZS_API + "/api/upsell-mode?ppayId=" + encodeURIComponent(__ppay) +
        "&email=" + encodeURIComponent(zsEmail) + "&mtzId=" + encodeURIComponent(zsMtz);
      var zsTry = 0;
      // The delays below SUM to ~42s (11 polls) — that is the real ceiling, NOT
      // the last value. It must clear the funnel→console webhook lag that writes
      // the sale_code the server matches on. Measured on real console buyers:
      // avg 6.5s, p95 9.4s, MAX 32.9s. So the window is sized to cover the ~33s
      // tail with margin — do NOT shrink it or slow-webhook buyers flash white.
      // Console buyers flip to black as soon as their sale_code lands; a direct
      // buyer never matches and reveals the price only after the window.
      var zsWait = [400, 900, 1400, 2000, 2800, 3800, 5000, 6500, 8500, 11000];
      function commitWhite() { if (__resolved) return; __resolved = true; __pa(); __unlock(); __loadReveal(LOAD_MIN); __trackMode("white"); }
      function commitBlack() { if (__resolved) return; __resolved = true; __pb(); __unlock(); __loadReveal(LOAD_MIN); __trackMode("black"); }
      (function zsCheck() {
        fetch(zsUrl, { cache: "no-store" })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (__resolved) return;
            if (d && d.mode === "customer") { commitBlack(); return; }
            if (zsTry < zsWait.length) setTimeout(zsCheck, zsWait[zsTry++]);
            else commitWhite();
          })
          .catch(function () {
            if (__resolved) return;
            if (zsTry < zsWait.length) setTimeout(zsCheck, zsWait[zsTry++]);
            else commitWhite();
          });
      })();
    })();
  } else {
    // No PerfectPay sale in the URL → not a console-origin buyer (email blast,
    // link scanner, or direct navigation): show the price (white). Never black.
    // Sem "preparando seu bônus" para quem não recarregou (seria mentira) — some
    // instantâneo e mostra a oferta com preço.
    __loadHideNow();
    __pa();
    __unlock();
    __trackMode("white");
  }
})();
