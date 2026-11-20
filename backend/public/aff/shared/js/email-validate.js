/**
 * Validação inline de e-mail — genérica e compartilhada por todos os funis
 * servidos pelo backend (insta-stalker, tinder-spy, snap-stalker, etc.).
 *
 * O e-mail ORIGINAL do funil é o que importa. Este script só:
 *   1) SUGERE correção de digitação ("você quis dizer gmail.com?") — grátis, local.
 *   2) de forma assíncrona e FAIL-OPEN, AVISA se o validador achar que não existe.
 * NUNCA bloqueia o envio — zero perda de lead. Pega qualquer <input type="email">
 * ou campo cujo id/name contenha "email" (captureEmail, lcEmail, email, ...).
 *
 * Idioma: detectado pela URL (/en/, /pt/, /es/...) com fallback no <html lang>.
 * Checagem ao vivo: /api/validate-email (mesma origem; cache-first; fail-open).
 */
(function () {
    var MSG = {
        en: { dym: 'Did you mean', warn: 'This email may not exist — double-check it to receive your access.' },
        es: { dym: '¿Quisiste decir', warn: 'Este correo podría no existir — verifícalo para recibir tu acceso.' },
        pt: { dym: 'Você quis dizer', warn: 'Esse e-mail parece não existir — confira para receber seu acesso.' },
        fr: { dym: 'Vouliez-vous dire', warn: "Cet e-mail pourrait ne pas exister — vérifiez-le pour recevoir votre accès." },
        it: { dym: 'Intendevi', warn: 'Questa email potrebbe non esistere — controllala per ricevere il tuo accesso.' },
        de: { dym: 'Meinten Sie', warn: 'Diese E-Mail existiert möglicherweise nicht — prüfe sie, um deinen Zugang zu erhalten.' }
    };
    function detectLang() {
        var m = ((window.__ZS_VPATH||location.pathname) || '').match(/\/(en|es|pt|fr|it|de)(\/|$)/i);
        if (m) return m[1].toLowerCase();
        var hl = (document.documentElement.getAttribute('lang') || '').slice(0, 2).toLowerCase();
        return MSG[hl] ? hl : 'en';
    }
    var M = MSG[detectLang()] || MSG.en;
    var COMMON = ['gmail.com','googlemail.com','yahoo.com','yahoo.co.uk','yahoo.com.br','yahoo.fr','yahoo.it','yahoo.de','ymail.com','hotmail.com','hotmail.co.uk','hotmail.com.br','hotmail.es','hotmail.fr','hotmail.it','hotmail.de','outlook.com','outlook.es','outlook.fr','outlook.it','outlook.de','outlook.com.br','live.com','msn.com','icloud.com','me.com','aol.com','protonmail.com','proton.me','gmx.com','gmx.net','gmx.de','web.de','t-online.de','mail.com','yandex.com','zoho.com','orange.fr','wanadoo.fr','free.fr','sfr.fr','laposte.net','libero.it','virgilio.it','alice.it','uol.com.br','bol.com.br','terra.com.br','globo.com'];
    var TLDS = ['com','net','org','co','io','edu','gov','com.br','co.uk','de','fr','it','es','pt'];
    function lev(a, b) { var m = a.length, n = b.length, i, j, d = []; for (i = 0; i <= m; i++) d[i] = [i]; for (j = 0; j <= n; j++) d[0][j] = j; for (i = 1; i <= m; i++) for (j = 1; j <= n; j++) d[i][j] = Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1] + (a.charAt(i-1) === b.charAt(j-1) ? 0 : 1)); return d[m][n]; }
    function closest(s, list, max) { var best = null, bd = 99, i, dist; for (i = 0; i < list.length; i++) { dist = lev(s, list[i]); if (dist < bd) { bd = dist; best = list[i]; } } return (bd > 0 && bd <= max) ? best : null; }
    function suggest(email) { var at = email.lastIndexOf('@'); if (at < 1) return null; var local = email.slice(0, at), domain = email.slice(at + 1).toLowerCase(); if (!domain) return null; var dc = closest(domain, COMMON, 2); if (dc && dc !== domain) return local + '@' + dc; var dot = domain.lastIndexOf('.'); if (dot > 0) { var base = domain.slice(0, dot), tld = domain.slice(dot + 1); var tc = closest(tld, TLDS, 1); if (tc && tc !== tld) return local + '@' + base + '.' + tc; } return null; }
    function hintFor(input) { var h = input.__emHint; if (h && h.parentNode) return h; h = document.createElement('div'); h.className = 'em-validate-hint'; h.style.cssText = 'font-size:12px;line-height:1.4;margin-top:6px;text-align:left;display:none;color:#f5c518;'; if (input.parentNode) { if (input.nextSibling) input.parentNode.insertBefore(h, input.nextSibling); else input.parentNode.appendChild(h); } input.__emHint = h; return h; }
    function clearHint(input) { var h = input.__emHint; if (h) { h.style.display = 'none'; h.innerHTML = ''; } }
    function showSuggest(input, s) { var h = hintFor(input); h.style.display = 'block'; h.innerHTML = M.dym + ' <a href="#" style="color:#e91e63;font-weight:700;text-decoration:underline;cursor:pointer;">' + s + '</a>?'; var a = h.getElementsByTagName('a')[0]; if (a) a.onclick = function (ev) { ev.preventDefault(); input.value = s; try { input.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {} clearHint(input); check(input); }; }
    function showWarn(input) { var h = hintFor(input); h.style.display = 'block'; h.innerHTML = ''; h.textContent = M.warn; }
    function check(input) {
        var v = (input.value || '').trim().toLowerCase();
        if (v.indexOf('@') < 1 || v.indexOf('.') < 0) { clearHint(input); return; }
        var s = suggest(v);
        if (s) { showSuggest(input, s); return; }
        clearHint(input);
        try {
            fetch('/api/validate-email?email=' + encodeURIComponent(v))
                .then(function (r) { return r.json(); })
                .then(function (d) { if (d && d.sendable === false && (input.value || '').trim().toLowerCase() === v) showWarn(input); })
                .catch(function () {});
        } catch (e) {}
    }
    function isEmailField(el) {
        if (!el || el.tagName !== 'INPUT') return false;
        var t = (el.getAttribute('type') || '').toLowerCase();
        if (t === 'email') return true;
        if (t && t !== 'text') return false;
        var k = ((el.id || '') + ' ' + (el.name || '')).toLowerCase();
        return k.indexOf('email') > -1 || k.indexOf('e-mail') > -1;
    }
    var timer;
    document.addEventListener('blur', function (e) {
        var el = e.target;
        if (isEmailField(el)) { clearTimeout(timer); timer = setTimeout(function () { check(el); }, 150); }
    }, true);
})();
