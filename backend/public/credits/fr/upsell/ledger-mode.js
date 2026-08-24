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
