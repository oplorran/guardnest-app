(function() {
    const LANGS = {
        pt: { code: 'pt', label: 'Português', flag: '🇧🇷', prefix: '' },
        en: { code: 'en', label: 'English', flag: '🇺🇸', prefix: 'en/' },
        es: { code: 'es', label: 'Español', flag: '🇪🇸', prefix: 'es/' },
        fr: { code: 'fr', label: 'Français', flag: '🇫🇷', prefix: 'fr/' },
        it: { code: 'it', label: 'Italiano', flag: '🇮🇹', prefix: 'it/' },
        de: { code: 'de', label: 'Deutsch', flag: '🇩🇪', prefix: 'de/' }
    };

    const PAGE_MAP = {
        'index.html':        { pt: 'index.html',        en: 'en/index.html',        es: 'es/index.html' },
        'whatsapp.html':     { pt: 'whatsapp.html',     en: 'en/whatsapp.html',     es: 'es/whatsapp.html' },
        'instagram.html':    { pt: 'instagram.html',    en: 'en/instagram.html',    es: 'es/instagram.html' },
        'tiktok.html':       { pt: 'tiktok.html',       en: 'en/tiktok.html',       es: 'es/tiktok.html' },
        'facebook.html':     { pt: 'facebook.html',     en: 'en/facebook.html',     es: 'es/facebook.html' },
        'telegram.html':     { pt: 'telegram.html',     en: 'en/telegram.html',     es: 'es/telegram.html' },
        'snapchat.html':     { pt: 'snapchat.html',     en: 'en/snapchat.html',     es: 'es/snapchat.html' },
        'alertas.html':      { pt: 'alertas.html',      en: 'en/alerts.html',       es: 'es/alertas.html' },
        'alerts.html':       { pt: 'alertas.html',      en: 'en/alerts.html',       es: 'es/alertas.html' },
        'artigos.html':      { pt: 'artigos.html',      en: 'en/articles.html',     es: 'es/articulos.html' },
        'articles.html':     { pt: 'artigos.html',      en: 'en/articles.html',     es: 'es/articulos.html' },
        'articulos.html':    { pt: 'artigos.html',      en: 'en/articles.html',     es: 'es/articulos.html' },
        'ferramentas.html':  { pt: 'ferramentas.html',  en: 'en/tools.html',        es: 'es/herramientas.html' },
        'tools.html':        { pt: 'ferramentas.html',  en: 'en/tools.html',        es: 'es/herramientas.html' },
        'herramientas.html': { pt: 'ferramentas.html',  en: 'en/tools.html',        es: 'es/herramientas.html' },
        'glossario.html':    { pt: 'glossario.html',    en: 'en/glossary.html',     es: 'es/glosario.html' },
        'glossary.html':     { pt: 'glossario.html',    en: 'en/glossary.html',     es: 'es/glosario.html' },
        'glosario.html':     { pt: 'glossario.html',    en: 'en/glossary.html',     es: 'es/glosario.html' },
        'contato.html':      { pt: 'contato.html',      en: 'en/contact.html',      es: 'es/contacto.html' },
        'contact.html':      { pt: 'contato.html',      en: 'en/contact.html',      es: 'es/contacto.html' },
        'contacto.html':     { pt: 'contato.html',      en: 'en/contact.html',      es: 'es/contacto.html' },
        'sobre.html':        { pt: 'sobre.html',        en: 'en/about.html',        es: 'es/sobre.html' },
        'about.html':        { pt: 'sobre.html',        en: 'en/about.html',        es: 'es/sobre.html' },
        'checklist.html':    { pt: 'checklist.html',    en: 'en/checklist.html',    es: 'es/checklist.html' },
        'teste-seguranca.html': { pt: 'teste-seguranca.html', en: 'en/security-test.html', es: 'es/test-seguridad.html' },
        'security-test.html':   { pt: 'teste-seguranca.html', en: 'en/security-test.html', es: 'es/test-seguridad.html' },
        'test-seguridad.html':  { pt: 'teste-seguranca.html', en: 'en/security-test.html', es: 'es/test-seguridad.html' },
        'estatisticas.html': { pt: 'estatisticas.html', en: 'en/statistics.html',   es: 'es/estadisticas.html' },
        'statistics.html':   { pt: 'estatisticas.html', en: 'en/statistics.html',   es: 'es/estadisticas.html' },
        'estadisticas.html': { pt: 'estatisticas.html', en: 'en/statistics.html',   es: 'es/estadisticas.html' },
        '404.html':          { pt: '404.html',          en: 'en/404.html',          es: 'es/404.html' },
        'privacidade.html':  { pt: 'privacidade.html',  en: 'en/privacy.html',      es: 'es/privacidad.html' },
        'privacy.html':      { pt: 'privacidade.html',  en: 'en/privacy.html',      es: 'es/privacidad.html' },
        'privacidad.html':   { pt: 'privacidade.html',  en: 'en/privacy.html',      es: 'es/privacidad.html' },
        'termos.html':       { pt: 'termos.html',       en: 'en/terms.html',        es: 'es/terminos.html' },
        'terms.html':        { pt: 'termos.html',       en: 'en/terms.html',        es: 'es/terminos.html' },
        'terminos.html':     { pt: 'termos.html',       en: 'en/terms.html',        es: 'es/terminos.html' },
        'disclaimer.html':   { pt: 'disclaimer.html',   en: 'en/disclaimer.html',   es: 'es/disclaimer.html' }
    };

    function injectStyles() {
        if (document.getElementById('i18n-styles')) return;
        var s = document.createElement('style');
        s.id = 'i18n-styles';
        s.textContent = [
            '.lang-selector{position:relative;z-index:10001}',
            '.lang-selector-btn{display:flex;align-items:center;gap:6px;padding:8px 14px;background:var(--bg-elevated,#1a1a2e);border:1px solid var(--border,#2a2a3e);border-radius:10px;color:var(--text-primary,#fff);cursor:pointer;font-size:.85rem;font-weight:600;transition:all .2s ease;font-family:inherit}',
            '.lang-selector-btn:hover{border-color:var(--primary,#00ff88);background:rgba(0,255,136,.05)}',
            '.lang-flag{font-size:1.1rem;line-height:1}',
            '.lang-code{letter-spacing:.05em}',
            '.lang-arrow{font-size:.6rem;transition:transform .2s ease;color:var(--text-muted,#888)}',
            '.lang-selector.open .lang-arrow{transform:rotate(180deg)}',
            '.lang-dropdown{position:absolute;top:calc(100% + 8px);right:0;background:var(--bg-card,#12121a);border:1px solid var(--border,#2a2a3e);border-radius:12px;padding:6px;min-width:180px;box-shadow:0 12px 40px rgba(0,0,0,.4);opacity:0;visibility:hidden;transform:translateY(-8px);transition:all .2s ease;backdrop-filter:blur(20px);z-index:10002}',
            '.lang-selector.open .lang-dropdown{opacity:1;visibility:visible;transform:translateY(0)}',
            '.lang-option{display:flex;align-items:center;gap:10px;padding:10px 14px;color:var(--text-secondary,#ccc);text-decoration:none;border-radius:8px;font-size:.9rem;transition:all .15s ease}',
            '.lang-option:hover{background:rgba(0,255,136,.08);color:var(--primary,#00ff88)}',
            '.lang-option.active{background:rgba(0,255,136,.1);color:var(--primary,#00ff88);font-weight:600}',
            '.lang-option .fa-check{margin-left:auto;font-size:.75rem;color:var(--primary,#00ff88)}',
            '.lang-name{flex:1}',
            '.lang-suggestion{position:fixed;top:90px;left:50%;transform:translateX(-50%) translateY(-20px);background:var(--bg-card,#12121a);border:1px solid var(--primary,#00ff88);border-radius:16px;padding:20px 28px;z-index:10002;box-shadow:0 12px 40px rgba(0,255,136,.15);opacity:0;transition:all .4s ease;max-width:500px;width:90%;backdrop-filter:blur(20px)}',
            '.lang-suggestion.visible{opacity:1;transform:translateX(-50%) translateY(0)}',
            '.lang-suggestion-content{display:flex;align-items:center;gap:16px;flex-wrap:wrap}',
            '.lang-suggestion-flag{font-size:2rem}',
            '.lang-suggestion-content p{flex:1;min-width:180px;margin:0;color:var(--text-primary,#fff);font-size:.95rem;line-height:1.5}',
            '.lang-suggestion-actions{display:flex;gap:10px;width:100%;justify-content:flex-end}',
            '.lang-suggestion-yes{padding:8px 22px;background:var(--primary,#00ff88);color:var(--bg-dark,#0a0a0f);border:none;border-radius:8px;font-weight:700;font-size:.9rem;cursor:pointer;font-family:inherit}',
            '.lang-suggestion-no{padding:8px 16px;background:transparent;color:var(--text-muted,#888);border:1px solid var(--border,#2a2a3e);border-radius:8px;font-size:.85rem;cursor:pointer;font-family:inherit}',
            '.lang-suggestion-no:hover{border-color:var(--text-secondary,#ccc);color:var(--text-secondary,#ccc)}',
            '@media(max-width:768px){.lang-code{display:none}.lang-selector-btn{padding:8px 10px}.lang-dropdown{right:-20px}}'
        ].join('');
        document.head.appendChild(s);
    }

    function getCurrentLang() {
        var marked = document.documentElement.getAttribute('data-cs-lang');
        if (marked && LANGS[marked]) return marked;
        var path = window.location.pathname;
        var folder = path.match(/\/cybershield\/(en|es|fr|it|de)(\/|$)/);
        if (folder) return folder[1];
        var htmlLang = (document.documentElement.getAttribute('lang') || '').toLowerCase();
        if (htmlLang.startsWith('en')) return 'en';
        if (htmlLang.startsWith('es')) return 'es';
        if (htmlLang.startsWith('fr')) return 'fr';
        if (htmlLang.startsWith('it')) return 'it';
        if (htmlLang.startsWith('de')) return 'de';
        if (htmlLang.startsWith('pt')) return 'pt';
        return 'pt';
    }

    function getCurrentPage() {
        var path = window.location.pathname;
        var parts = path.split('/').filter(Boolean);
        var filename = parts[parts.length - 1] || 'index.html';
        if (filename === '' || filename.indexOf('.') === -1) return 'index.html';
        return filename;
    }

    function getBaseFromCurrent() {
        var lang = getCurrentLang();
        var page = getCurrentPage();

        for (var baseKey in PAGE_MAP) {
            if (!PAGE_MAP.hasOwnProperty(baseKey)) continue;
            var mapping = PAGE_MAP[baseKey];
            var mappedFile = mapping[lang];
            if (!mappedFile) continue;
            var mappedName = mappedFile.split('/').pop();
            if (mappedName === page) return baseKey;
        }
        return null;
    }

    function getRootPath() {
        var path = window.location.pathname;
        var lang = getCurrentLang();

        if (lang === 'pt') {
            var parts = path.split('/').filter(Boolean);
            var filename = parts[parts.length - 1] || '';
            if (filename.indexOf('.') === -1) return '';
            parts.pop();
            var dirDepth = parts.length;
            if (dirDepth === 0) return '';
            var pathStr = path.toLowerCase();
            if (pathStr.includes('/artigos/') || pathStr.includes('/metodos/') || pathStr.includes('/ferramentas/')) return '../';
            return '';
        }

        var segments = path.split('/').filter(Boolean);
        if (segments.length <= 2) return '../';
        return '../../';
    }

    function getUrlForLang(targetLang) {
        var abs = {
            pt: '/cybershield/',
            en: '/cybershield/en/',
            es: '/cybershield/es/',
            fr: '/cybershield/fr/',
            it: '/cybershield/it/',
            de: '/cybershield/de/'
        };
        var path = window.location.pathname;
        if (path.indexOf('/cybershield/') !== -1 || path.indexOf('/whatsapp/') !== -1 || path.indexOf('/instagram/') !== -1 || /^\/(de|fr|it|es|en)\//.test(path)) {
            return abs[targetLang] || abs.pt;
        }
        var currentLang = getCurrentLang();
        var basePage = getBaseFromCurrent();
        var root = getRootPath();

        if (currentLang !== 'pt') {
            root = root || '../';
        }

        if (!basePage || !PAGE_MAP[basePage] || !PAGE_MAP[basePage][targetLang]) {
            if (targetLang === 'pt') return root + 'index.html';
            return root + LANGS[targetLang].prefix + 'index.html';
        }

        var targetPath = PAGE_MAP[basePage][targetLang];

        if (targetLang === currentLang) {
            return targetPath.replace(LANGS[targetLang].prefix, '');
        }

        if (currentLang === 'pt') {
            if (targetLang === 'pt') return basePage;
            return targetPath;
        }

        if (targetLang === 'pt') {
            return root + targetPath;
        }

        return root + targetPath;
    }

    function detectBrowserLang() {
        var lang = (navigator.language || navigator.userLanguage || 'pt').toLowerCase();
        if (lang.startsWith('pt')) return 'pt';
        if (lang.startsWith('es')) return 'es';
        if (lang.startsWith('fr')) return 'fr';
        if (lang.startsWith('it')) return 'it';
        if (lang.startsWith('de')) return 'de';
        if (lang.startsWith('en')) return 'en';
        return 'en';
    }

    function handleAutoDetect() {
        // O idioma da página já é escolhido pelo PAÍS do IP (no servidor).
        // Não sugerimos trocar com base no idioma do navegador — isso fazia
        // aparecer um aviso em português numa página alemã, por exemplo.
        // Só registramos o idioma atual para as páginas internas herdarem.
        try {
            if (localStorage.getItem('cyberShieldLangChosen') !== '1') {
                localStorage.setItem('cyberShieldLang', getCurrentLang());
            }
        } catch (e) {}
    }

    function applyInPlace(lang) {
        if (document.documentElement.getAttribute('data-cs-shell') !== 'en' || typeof window.csApplyLang !== 'function') return false;
        if (!LANGS[lang]) return false;
        localStorage.setItem('cyberShieldLang', lang);
        localStorage.setItem('cyberShieldLangChosen', '1');
        document.documentElement.setAttribute('data-cs-lang', lang);
        document.documentElement.lang = lang;
        window.csApplyLang(lang);
        return true;
    }

    function showLangSuggestion(suggestedLang) {
        var langInfo = LANGS[suggestedLang];
        if (!langInfo) return;

        var messages = {
            en: 'We detected your language is English. Switch to English?',
            es: 'Detectamos que tu idioma es español. ¿Cambiar a español?',
            pt: 'Detectamos que seu idioma é português. Mudar para português?',
            fr: 'Nous avons détecté que votre langue est le français. Passer au français ?',
            it: 'Abbiamo rilevato che la tua lingua è l\'italiano. Passare all\'italiano?',
            de: 'Wir haben erkannt, dass Ihre Sprache Deutsch ist. Zu Deutsch wechseln?'
        };

        var banner = document.createElement('div');
        banner.className = 'lang-suggestion';
        banner.innerHTML =
            '<div class="lang-suggestion-content">' +
                '<span class="lang-suggestion-flag">' + langInfo.flag + '</span>' +
                '<p>' + messages[suggestedLang] + '</p>' +
                '<div class="lang-suggestion-actions">' +
                    '<button class="lang-suggestion-yes">' + ({ en: 'Yes', es: 'Sí', pt: 'Sim', fr: 'Oui', it: 'Sì', de: 'Ja' }[suggestedLang] || 'Yes') + '</button>' +
                    '<button class="lang-suggestion-no">' + ({ en: 'No, thanks', es: 'No, gracias', pt: 'Não, obrigado', fr: 'Non, merci', it: 'No, grazie', de: 'Nein, danke' }[suggestedLang] || 'No') + '</button>' +
                '</div>' +
            '</div>';
        document.body.appendChild(banner);

        requestAnimationFrame(function() {
            requestAnimationFrame(function() { banner.classList.add('visible'); });
        });

        banner.querySelector('.lang-suggestion-yes').addEventListener('click', function() {
            if (!applyInPlace(suggestedLang)) {
                localStorage.setItem('cyberShieldLang', suggestedLang);
                window.location.href = getUrlForLang(suggestedLang);
                return;
            }
            banner.classList.remove('visible');
            setTimeout(function() { banner.remove(); }, 400);
        });

        banner.querySelector('.lang-suggestion-no').addEventListener('click', function() {
            localStorage.setItem('cyberShieldLang', getCurrentLang());
            banner.classList.remove('visible');
            setTimeout(function() { banner.remove(); }, 400);
        });
    }

    function createLangSelector() {
        var navActions = document.querySelector('.nav-actions');
        if (!navActions) return;

        var oldBtns = navActions.querySelectorAll('a.btn-secondary');
        oldBtns.forEach(function(btn) {
            var href = btn.getAttribute('href') || '';
            if (href.includes('index.html') && (btn.textContent.trim() === 'EN' || btn.textContent.trim() === 'PT' || btn.textContent.trim() === 'ES')) {
                btn.remove();
            }
        });

        var existing = navActions.querySelector('.lang-selector');
        if (existing) existing.remove();

        var currentLang = getCurrentLang();
        var currentInfo = LANGS[currentLang];

        var selector = document.createElement('div');
        selector.className = 'lang-selector';

        var ariaLabels = { pt: 'Selecionar idioma', en: 'Select language', es: 'Seleccionar idioma' };
        var ariaLabel = ariaLabels[currentLang] || ariaLabels.pt;

        var btnHTML = '<button class="lang-selector-btn" aria-label="' + ariaLabel + '" aria-expanded="false">' +
            '<span class="lang-flag">' + currentInfo.flag + '</span>' +
            '<span class="lang-code">' + currentInfo.code.toUpperCase() + '</span>' +
            '<i class="fas fa-chevron-down lang-arrow"></i>' +
            '</button>';

        var dropdownHTML = '<div class="lang-dropdown" role="menu">';
        var langKeys = ['pt', 'en', 'es', 'fr', 'it', 'de'];
        for (var i = 0; i < langKeys.length; i++) {
            var lang = LANGS[langKeys[i]];
            var isActive = langKeys[i] === currentLang;
            dropdownHTML += '<a href="' + getUrlForLang(lang.code) + '" class="lang-option' + (isActive ? ' active' : '') + '" role="menuitem" data-lang="' + lang.code + '">' +
                '<span class="lang-flag">' + lang.flag + '</span>' +
                '<span class="lang-name">' + lang.label + '</span>' +
                (isActive ? '<i class="fas fa-check"></i>' : '') +
                '</a>';
        }
        dropdownHTML += '</div>';

        selector.innerHTML = btnHTML + dropdownHTML;

        var themeToggle = navActions.querySelector('.theme-toggle, .search-toggle');
        if (themeToggle) {
            navActions.insertBefore(selector, themeToggle);
        } else {
            var primaryBtn = navActions.querySelector('.btn-primary');
            if (primaryBtn) {
                navActions.insertBefore(selector, primaryBtn);
            } else {
                navActions.appendChild(selector);
            }
        }

        var btn = selector.querySelector('.lang-selector-btn');

        btn.addEventListener('click', function(e) {
            e.stopPropagation();
            var isOpen = selector.classList.toggle('open');
            btn.setAttribute('aria-expanded', String(isOpen));
        });

        selector.querySelector('.lang-dropdown').querySelectorAll('.lang-option').forEach(function(opt) {
            opt.addEventListener('click', function(e) {
                var lang = opt.getAttribute('data-lang');
                if (!applyInPlace(lang)) {
                    // Página interna (artigo, plataforma): não tem o dicionário
                    // completo. Recarrega a MESMA página no idioma escolhido, em
                    // vez de jogar o leitor para a home.
                    e.preventDefault();
                    try {
                        localStorage.setItem('cyberShieldLang', lang);
                        localStorage.setItem('cyberShieldLangChosen', '1');
                    } catch (err) {}
                    window.location.reload();
                    return;
                }
                e.preventDefault();
                var codeEl = selector.querySelector('.lang-code');
                if (codeEl) codeEl.textContent = LANGS[lang].code.toUpperCase();
                var flagEl = selector.querySelector('.lang-selector-btn .lang-flag');
                if (flagEl) flagEl.textContent = LANGS[lang].flag;
                selector.querySelectorAll('.lang-option').forEach(function(o) {
                    var on = o.getAttribute('data-lang') === lang;
                    o.classList.toggle('active', on);
                    var check = o.querySelector('.fa-check');
                    if (on && !check) o.insertAdjacentHTML('beforeend', '<i class="fas fa-check"></i>');
                    else if (!on && check) check.remove();
                });
                selector.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
            });
        });

        document.addEventListener('click', function(e) {
            if (!selector.contains(e.target)) {
                selector.classList.remove('open');
                btn.setAttribute('aria-expanded', 'false');
            }
        });
    }

    function init() {
        injectStyles();
        createLangSelector();
        handleAutoDetect();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
