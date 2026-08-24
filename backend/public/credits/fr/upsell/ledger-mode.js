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
  // --- CTA breath gate: brief pause so rapid-fire charges across the chain
  // are not declined by the processor. Does not change where links point. ---
  (function gate() {
    var acts = document.getElementById("acts");
    if (!acts) return;
    var fill = document.getElementById("gateFill");
    var MS = 2500;
    if (fill) {
      fill.style.transitionDuration = MS + "ms";
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          fill.style.width = "100%";
        });
      });
    }
    setTimeout(function () {
      acts.classList.remove("is-locked");
    }, MS);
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
    __pb();
  } else {
    __pa();
    var zsp = new URLSearchParams(window.location.search);
    var zsPpay = zsp.get("ppayId") || zsp.get("ppayid") || "";
    var zsEmail = zsp.get("email") || zsp.get("e") || localStorage.getItem("userEmail") || "";
    var zsMtz = zsp.get("venda") || zsp.get("transacao") || "";
    if (zsMtz === "0") zsMtz = "";
    if (zsPpay || zsEmail || zsMtz) {
      var ZS_API = window.ZAPSPY_API_URL || "https://zapspy-funnel-production.up.railway.app";
      var zsUrl =
        ZS_API +
        "/api/upsell-mode?ppayId=" +
        encodeURIComponent(zsPpay) +
        "&email=" +
        encodeURIComponent(zsEmail) +
        "&mtzId=" +
        encodeURIComponent(zsMtz);
      var zsTry = 0;
      var zsWait = [0, 2000, 2500, 3000, 4000, 5000, 6000, 7000];
      (function zsCheck() {
        fetch(zsUrl, { cache: "no-store" })
          .then(function (r) {
            return r.json();
          })
          .then(function (d) {
            if (d && d.mode === "customer") {
              __pb();
              return;
            }
            if (++zsTry < zsWait.length) setTimeout(zsCheck, zsWait[zsTry]);
          })
          .catch(function () {
            if (++zsTry < zsWait.length) setTimeout(zsCheck, zsWait[zsTry]);
          });
      })();
    }
  }
})();
