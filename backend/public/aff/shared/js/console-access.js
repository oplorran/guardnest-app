/**
 * CTA de acesso ao console na página de obrigado (depois de todos os upsells).
 * Lê o e-mail da URL ou do localStorage e manda pra
 * stalker.xaimonitor.com/register já preenchido. Sem senha no console.
 */
(function () {
    var CONSOLE = 'https://stalker.xaimonitor.com/register';
    var COPY = {
        en: { kicker: 'Your access is ready', title: 'Open your console now', sub: 'No password. Use the same email you bought with.', cta: 'Open my console', fallback: 'If the button does not open, check the purchase email — including spam.' },
        es: { kicker: 'Tu acceso está listo', title: 'Abre tu panel ahora', sub: 'Sin contraseña. Usa el mismo correo de la compra.', cta: 'Abrir mi panel', fallback: 'Si el botón no abre, revisa el correo de la compra — incluida la carpeta de spam.' },
        pt: { kicker: 'Seu acesso está pronto', title: 'Abra seu console agora', sub: 'Sem senha. Use o mesmo e-mail da compra.', cta: 'Abrir meu console', fallback: 'Se o botão não abrir, confira o e-mail da compra — inclusive o spam.' },
        fr: { kicker: 'Votre accès est prêt', title: 'Ouvrez votre console', sub: "Pas de mot de passe. Utilisez l'e-mail de l'achat.", cta: 'Ouvrir ma console', fallback: "Si le bouton n'ouvre pas, vérifiez l'e-mail d'achat — y compris les spams." },
        it: { kicker: 'Il tuo accesso è pronto', title: 'Apri la console ora', sub: "Nessuna password. Usa l'e-mail dell'acquisto.", cta: 'Apri la console', fallback: "Se il pulsante non apre, controlla l'e-mail d'acquisto — anche lo spam." },
        de: { kicker: 'Dein Zugang ist bereit', title: 'Konsole jetzt öffnen', sub: 'Kein Passwort. Nutze die E-Mail deines Kaufs.', cta: 'Konsole öffnen', fallback: 'Wenn der Button nicht öffnet, prüfe die Kauf-E-Mail — auch den Spam.' }
    };

    function qs(name) {
        try { return new URLSearchParams(location.search).get(name) || ''; } catch (e) { return ''; }
    }
    function ls(key) {
        try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
    }
    function pickEmail() {
        var raw = qs('email') || qs('e') || qs('customer_email') || ls('userEmail') || ls('email') || '';
        raw = String(raw).trim();
        if (raw.indexOf('@') === -1) return '';
        return raw;
    }
    function lang() {
        var html = (document.documentElement.lang || '').slice(0, 2).toLowerCase();
        if (COPY[html]) return html;
        var path = ((window.__ZS_VPATH||location.pathname) || '').toLowerCase();
        if (path.indexOf('espanhol') !== -1 || path.indexOf('insta-es') !== -1 || path.indexOf('/es/') !== -1) return 'es';
        if (path.indexOf('portugues') !== -1 || path.indexOf('insta-pt') !== -1) return 'pt';
        if (path.indexOf('frances') !== -1 || path.indexOf('insta-fr') !== -1) return 'fr';
        if (path.indexOf('italiano') !== -1 || path.indexOf('insta-it') !== -1) return 'it';
        if (path.indexOf('alemao') !== -1 || path.indexOf('insta-de') !== -1) return 'de';
        return 'en';
    }

    function hrefFor(email, lg) {
        // src=thankyou marca a origem no cadastro (acqSource, first-touch em
        // zapspy_users). Assim medimos quantos acessos vêm do botão da página de
        // obrigado — caminho que NÃO depende do e-mail chegar — vs. do e-mail.
        // lang= pré-seleciona o idioma do console (sem atrito: o comprador não
        // precisa tocar no seletor de idioma).
        var params = 'src=thankyou';
        if (lg) params += '&lang=' + lg;
        if (email) params += '&email=' + encodeURIComponent(email);
        return CONSOLE + '?' + params;
    }

    function inject() {
        if (document.getElementById('consoleAccessCard')) return;
        var lg = lang();
        var t = COPY[lg];
        var email = pickEmail();
        var href = hrefFor(email, lg);

        var style = document.createElement('style');
        style.textContent =
            '#consoleAccessCard{margin:0 0 28px;padding:22px 20px;border-radius:14px;background:linear-gradient(180deg,#16351f,#102418);border:1px solid rgba(74,222,128,.35);text-align:center}' +
            '#consoleAccessCard .ca-kicker{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#86efac;margin:0 0 8px;font-weight:700}' +
            '#consoleAccessCard h2{margin:0 0 8px;font-size:22px;line-height:1.25;color:#f0fdf4}' +
            '#consoleAccessCard .ca-sub{margin:0 0 16px;color:#bbf7d0;font-size:14px;line-height:1.5}' +
            '#consoleAccessCard .ca-email{display:block;margin:0 0 14px;color:#4ade80;font-size:13px;word-break:break-all}' +
            '#consoleAccessCard a.ca-btn{display:inline-block;background:#22c55e;color:#052e16;text-decoration:none;font-weight:800;font-size:16px;padding:14px 28px;border-radius:10px;min-height:44px;line-height:16px}' +
            '#consoleAccessCard a.ca-btn:hover{background:#4ade80}' +
            '#consoleAccessCard .ca-fb{margin:12px 0 0;font-size:12px;color:#86efac;line-height:1.4}';
        document.head.appendChild(style);

        var card = document.createElement('div');
        card.id = 'consoleAccessCard';
        card.innerHTML =
            '<div class="ca-kicker">' + t.kicker + '</div>' +
            '<h2>' + t.title + '</h2>' +
            '<p class="ca-sub">' + t.sub + '</p>' +
            (email ? '<span class="ca-email">' + email.replace(/</g, '') + '</span>' : '') +
            '<a class="ca-btn" id="consoleAccessBtn" href="' + href + '">' + t.cta + '</a>' +
            '<p class="ca-fb">' + t.fallback + '</p>';

        var after = document.querySelector('.success-header') || document.querySelector('h1');
        if (after && after.parentNode) {
            if (after.classList && after.classList.contains('success-header')) after.parentNode.insertBefore(card, after.nextSibling);
            else after.parentNode.insertBefore(card, after.nextSibling);
        } else {
            var wrap = document.querySelector('.container') || document.querySelector('.wrap') || document.body;
            wrap.insertBefore(card, wrap.firstChild);
        }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject);
    else inject();
})();
