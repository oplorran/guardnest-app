/**
 * Upsell 1-clique — pré-preenchimento + tracking (PT/BR)
 *
 * Os links de upsell do PerfectPay são estáticos (`?upsell=true`). O 1-clique
 * NATIVO do PerfectPay reaproveita os dados da 1ª compra — mas quando ele NÃO
 * dispara (1ª compra via PIX, cookie perdido, troca de domínio/navegador), o
 * comprador cai num checkout VAZIO e precisa redigitar tudo → desiste.
 *
 * Este enhancer anexa nome/email/telefone + ppayId/sck/UTMs/fbc/fbp aos links
 * de upsell, de forma que MESMO no fallback (sem 1-clique) o checkout já venha
 * pré-preenchido e o PIX saia em 1–2 toques. Nunca sobrescreve parâmetros que o
 * PerfectPay já tenha colocado no link. Mesmo padrão já usado no checkout.js.
 */
(function () {
    'use strict';

    function qp() {
        try { return new URLSearchParams(window.location.search); }
        catch (e) { return new URLSearchParams(); }
    }
    function ls(k) {
        try { return localStorage.getItem(k) || ''; } catch (e) { return ''; }
    }
    function cookie(name) {
        var m = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
        return m ? m[2] : '';
    }

    function collect() {
        var p = qp();
        var data = {};

        // PII: parâmetros do redirect do PerfectPay têm prioridade; localStorage
        // (capturado no lead-gate do funil) é o fallback.
        var email = p.get('email') || p.get('e') || ls('userEmail');
        var name  = p.get('fullName') || p.get('payerName') || p.get('name') || ls('userName');
        var phone = (p.get('phone') || p.get('telefone') || ls('userWhatsApp') || '').replace(/\D/g, '');
        if (email) data.email = email;
        if (name)  data.name = name;
        if (phone) data.phone = phone;

        // ppayId da compra anterior (reforça o 1-clique nativo do PerfectPay).
        var ppay = p.get('ppayId') || p.get('ppayid');
        if (ppay) data.ppayId = ppay;

        // sck = visitor_id do funil (atribuição de venda de afiliado, igual checkout.js).
        var vid = ls('visitor_id');
        if (vid) data.sck = vid;

        // UTMs: URL primeiro, depois utm_params salvo no localStorage.
        var saved = {};
        try { saved = JSON.parse(ls('utm_params') || '{}'); } catch (e) {}
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
            var v = p.get(k) || saved[k];
            if (v) data[k] = v;
        });

        var fbclid = p.get('fbclid'); if (fbclid) data.fbclid = fbclid;
        var fbc = cookie('_fbc'); if (fbc) data.fbc = fbc;
        var fbp = cookie('_fbp'); if (fbp) data.fbp = fbp;

        return data;
    }

    function enhanceLink(a, data) {
        if (!a) return;
        var raw = a.getAttribute('href') || '';
        if (raw.indexOf('perfectpay') === -1) return; // só links de checkout
        var u;
        try { u = new URL(a.href); } catch (e) { return; }
        Object.keys(data).forEach(function (k) {
            var v = data[k];
            if (v && !u.searchParams.has(k)) u.searchParams.set(k, v);
        });
        a.href = u.toString();
    }

    function run() {
        var data = collect();
        function apply() {
            var links = document.querySelectorAll('a[href*="perfectpay"]');
            for (var i = 0; i < links.length; i++) enhanceLink(links[i], data);
        }
        apply();
        // O gate cliente/preço (__pb) pode copiar o href do botão de compra p/ o
        // link de "recusar" DEPOIS deste script. Expomos p/ re-aplicar quando
        // necessário e reforçamos com um retry curto para pegar links tardios.
        window.__zsEnhanceUpsell = function () { data = collect(); apply(); };
        setTimeout(apply, 1200);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', run);
    } else {
        run();
    }
})();
