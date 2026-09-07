/**
 * FamilyGuard — lógica compartilhada do funil.
 *
 * Produto REAL de controle parental. Nada aqui é página-isca: o funil é a
 * própria oferta, então o caminho é linear e honesto (quiz → plano → teste).
 */
(function () {
    var STATE_KEY = 'fg_state';
    var TOTAL_STEPS = 6;

    // Mesma origem: o funil é servido pelo próprio backend.
    window.FG_API = location.origin;

    /**
     * Links de pagamento por plano. Enquanto vazios, o CTA cria a conta de
     * teste (7 dias, sem cartão) e manda o link de instalação por e-mail.
     * Preencha quando o produto tiver checkout ativo.
     */
    var CHECKOUT = {
        basic: '',
        family: '',
        premium: ''
    };

    /**
     * Preços por moeda, já formatados no padrão de cada região.
     *
     * ATENÇÃO: hoje isto é só exibição. No dia em que CHECKOUT for preenchido,
     * cada valor aqui tem que bater exatamente com o que a cobrança faz —
     * anunciar em R$ e cobrar em US$ é motivo de chargeback.
     */
    var CURRENCIES = {
        USD: { basic: '$4.99', family: '$8.99', premium: '$14.99' },
        EUR: { basic: '€4,99', family: '€8,99', premium: '€14,99' },
        GBP: { basic: '£4.49', family: '£7.99', premium: '£12.99' },
        BRL: { basic: 'R$ 24,90', family: 'R$ 44,90', premium: 'R$ 74,90' },
        MXN: { basic: 'MX$99', family: 'MX$179', premium: 'MX$299' }
    };

    // A moeda vem do país, não do idioma: quem fala espanhol no México paga
    // em peso, não em euro. O idioma só entra como último recurso.
    var CURRENCY_BY_COUNTRY = {
        BR: 'BRL', MX: 'MXN', GB: 'GBP',
        PT: 'EUR', ES: 'EUR', FR: 'EUR', IT: 'EUR', DE: 'EUR', AT: 'EUR',
        NL: 'EUR', BE: 'EUR', LU: 'EUR', IE: 'EUR', FI: 'EUR', GR: 'EUR'
    };

    // Sem país conhecido, dólar é o palpite menos errado — só português e os
    // idiomas da zona do euro têm moeda óbvia sem saber onde a pessoa está.
    var CURRENCY_BY_LANG = { pt: 'BRL', de: 'EUR', fr: 'EUR', it: 'EUR', es: 'USD', en: 'USD' };

    var GEO_KEY = 'fg_country';

    function country() {
        try { return localStorage.getItem(GEO_KEY) || ''; } catch (e) { return ''; }
    }

    /** Descobre o país uma vez e guarda; nas próximas etapas já sai do cache. */
    function resolveCountry() {
        var cached = country();
        if (cached) return Promise.resolve(cached);

        return fetch(window.FG_API + '/api/geo', { credentials: 'omit' })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                var cc = (d && d.success) ? String(d.country_code || '').toUpperCase() : '';
                if (cc) { try { localStorage.setItem(GEO_KEY, cc); } catch (e) {} }
                return cc;
            })
            .catch(function () { return ''; });
    }

    function currency() {
        var byCountry = CURRENCY_BY_COUNTRY[country()];
        if (byCountry) return CURRENCIES[byCountry];
        var lang = (window.FGI18N && window.FGI18N.lang) || 'en';
        return CURRENCIES[CURRENCY_BY_LANG[lang] || 'USD'];
    }

    /**
     * Preenche os <span data-price="basic|family|premium">.
     * Pinta na hora com o que já se sabe e repinta quando o país chegar, para
     * a página nunca ficar com preço em branco esperando a rede.
     */
    function prices() {
        var paint = function () {
            var cur = currency();
            document.querySelectorAll('[data-price]').forEach(function (el) {
                var p = el.getAttribute('data-price');
                if (cur[p]) el.textContent = cur[p];
            });
        };

        paint();
        document.addEventListener('fg:lang', paint);
        resolveCountry().then(paint);
    }

    // ── Estado ──
    function all() {
        try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); }
        catch (e) { return {}; }
    }

    function get(k) {
        var s = all();
        return Object.prototype.hasOwnProperty.call(s, k) ? s[k] : null;
    }

    function set(k, v) {
        var s = all();
        s[k] = v;
        try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch (e) {}
    }

    // ── Navegação preservando query (lang, utm_*, etc.) ──
    function go(page) {
        var qs = location.search || '';
        location.href = page + qs;
    }

    function back() {
        if (history.length > 1) history.back();
        else go('index.html');
    }

    // ── Barra de progresso ──
    function progress(step) {
        var track = document.querySelector('[data-fg-progress]');
        if (!track) return;
        var fill = track.querySelector('.fg-progress-fill');
        var label = document.querySelector('[data-fg-progress-label]');
        if (fill) fill.style.width = Math.round((step / TOTAL_STEPS) * 100) + '%';
        if (label) {
            var render = function () {
                label.textContent = window.FGI18N.t('progress.step') + ' ' + step + ' '
                    + window.FGI18N.t('progress.of') + ' ' + TOTAL_STEPS;
            };
            render();
            document.addEventListener('fg:lang', render);
        }
    }

    /**
     * Liga um grupo de opções.
     * @param {string} key       chave no estado
     * @param {string} next      página seguinte (se null, não navega)
     * @param {boolean} multi    permite múltipla escolha
     */
    function options(key, next, multi) {
        var els = Array.prototype.slice.call(document.querySelectorAll('[data-opt]'));
        if (!els.length) return;

        var chosen = multi ? (get(key) || []) : get(key);

        function paint() {
            els.forEach(function (el) {
                var v = el.getAttribute('data-opt');
                var on = multi ? chosen.indexOf(v) !== -1 : chosen === v;
                el.classList.toggle('is-on', !!on);
            });
            var cta = document.querySelector('[data-fg-next]');
            if (cta && multi) cta.disabled = chosen.length === 0;
        }

        els.forEach(function (el) {
            el.addEventListener('click', function () {
                var v = el.getAttribute('data-opt');
                if (multi) {
                    var i = chosen.indexOf(v);
                    if (i === -1) chosen.push(v); else chosen.splice(i, 1);
                    set(key, chosen);
                    paint();
                } else {
                    set(key, v);
                    paint();
                    if (next) setTimeout(function () { go(next); }, 160);
                }
            });
        });

        var cta = document.querySelector('[data-fg-next]');
        if (cta && next) {
            cta.addEventListener('click', function () {
                if (multi && chosen.length === 0) return;
                go(next);
            });
        }

        paint();
    }

    /**
     * Plano recomendado a partir das respostas — o "Família" é o caminho
     * natural de quem escolheu mais de um filho ou pediu alertas de risco.
     */
    function recommend() {
        var kids = get('who');
        var concern = get('concern');
        var apps = get('apps') || [];

        if (kids === 'both') return 'premium';
        if (concern === 'where') return 'premium';
        if (concern === 'strangers' || concern === 'bully' || apps.length >= 3) return 'family';
        return 'family';
    }

    // ── DDIs do seletor de telefone ──
    var CODES = [
        ['+1', 'US / CA'], ['+44', 'UK'], ['+61', 'AU'], ['+353', 'IE'],
        ['+64', 'NZ'], ['+27', 'ZA'], ['+55', 'BR'], ['+351', 'PT'],
        ['+34', 'ES'], ['+52', 'MX'], ['+54', 'AR'], ['+56', 'CL'],
        ['+57', 'CO'], ['+51', 'PE'], ['+33', 'FR'], ['+32', 'BE'],
        ['+41', 'CH'], ['+39', 'IT'], ['+49', 'DE'], ['+43', 'AT'],
        ['+31', 'NL'], ['+46', 'SE'], ['+45', 'DK'], ['+47', 'NO']
    ];

    function countryOptions() {
        return CODES.map(function (c) {
            return '<option value="' + c[0] + '">' + c[1] + ' ' + c[0] + '</option>';
        }).join('');
    }

    /** DDI sugerido pelo idioma ativo, só como padrão amigável. */
    function defaultCode() {
        var byLang = { pt: '+55', es: '+34', fr: '+33', it: '+39', de: '+49', en: '+1' };
        return byLang[(window.FGI18N && window.FGI18N.lang) || 'en'] || '+1';
    }

    // ── Cadastro do teste gratuito ──
    function startTrial(plan) {
        set('plan', plan);

        if (CHECKOUT[plan]) {
            location.href = CHECKOUT[plan];
            return;
        }
        openSignup(plan);
    }

    function openSignup(plan) {
        var t = window.FGI18N.t;

        var wrap = document.createElement('div');
        wrap.className = 'fg-modal';
        wrap.innerHTML =
            '<div class="fg-modal-box">'
            + '<h2>' + t('e.title') + '</h2>'
            + '<p class="fg-lead" style="margin-bottom:14px;">' + t('e.sub') + '</p>'
            + '<div class="fg-field"><label class="fg-label">' + t('e.name') + '</label>'
            + '<input class="fg-input" id="fgName" type="text" autocomplete="name"></div>'
            + '<div class="fg-field"><label class="fg-label">' + t('e.email') + '</label>'
            + '<input class="fg-input" id="fgEmail" type="email" autocomplete="email" inputmode="email"></div>'
            + '<p class="fg-error" id="fgErr"></p>'
            + '<button class="fg-btn fg-btn-teal" id="fgGo">' + t('e.submit') + '</button>'
            + '<button class="fg-btn fg-btn-ghost" id="fgCancel" style="margin-top:9px;">'
            + t('back') + '</button>'
            + '</div>';
        document.body.appendChild(wrap);

        var email = wrap.querySelector('#fgEmail');
        var name = wrap.querySelector('#fgName');
        var err = wrap.querySelector('#fgErr');
        var btn = wrap.querySelector('#fgGo');

        function close() {
            wrap.remove();
            document.removeEventListener('keydown', onKey);
        }

        function onKey(ev) {
            if (ev.key === 'Escape') close();
        }

        function submit() {
            if (btn.disabled) return;
            var e = (email.value || '').trim();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) {
                err.textContent = t('e.invalid');
                email.focus();
                return;
            }
            err.textContent = '';
            btn.disabled = true;
            btn.textContent = t('e.sending');

            set('email', e);
            submitLead({ name: (name.value || '').trim(), email: e, plan: plan })
                .then(function () { go('welcome.html'); })
                .catch(function () { go('welcome.html'); });
        }

        wrap.querySelector('#fgCancel').addEventListener('click', close);
        document.addEventListener('keydown', onKey);
        // Fechar clicando fora da caixa, não dentro dela.
        wrap.addEventListener('click', function (ev) {
            if (ev.target === wrap) close();
        });

        btn.addEventListener('click', submit);

        // Enter no teclado (inclusive o "Ir" do teclado do celular) envia.
        [name, email].forEach(function (el) {
            el.addEventListener('keydown', function (ev) {
                if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
            });
        });

        setTimeout(function () { name.focus(); }, 60);
    }

    function submitLead(data) {
        var payload = {
            name: data.name || null,
            email: data.email,
            language: (window.FGI18N && window.FGI18N.lang) || 'en',
            source: 'familyguard',
            targetPhone: get('childPhone') || null,
            targetGender: get('who') === 'daughter' ? 'female'
                : (get('who') === 'son' ? 'male' : null)
        };

        var qs = new URLSearchParams(location.search);
        ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (k) {
            if (qs.get(k)) payload[k] = qs.get(k);
        });

        return fetch(window.FG_API + '/api/leads', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
    }

    // ── Cabeçalho e rodapé compartilhados ──
    // Chamado por um <script> inline logo após o placeholder, ainda durante o
    // parse: garante que o <select> de idioma exista antes do i18n inicializar.
    var SHIELD = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
        + '<path d="M12 1.8 4 4.6v6.2c0 5.1 3.4 9.8 8 11.2 4.6-1.4 8-6.1 8-11.2V4.6l-8-2.8Zm-1.1 14.4-3.3-3.3'
        + ' 1.6-1.6 1.7 1.7 4.3-4.3 1.6 1.6-5.9 5.9Z"/></svg>';

    var GLOBE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'
        + '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm6.9 6h-2.5a15.6 15.6 0 0 0-1.3-3.4A8 8 0 0 1 18.9 8Z'
        + 'M12 4.1c.6.9 1.3 2.2 1.7 3.9h-3.4c.4-1.7 1.1-3 1.7-3.9ZM4.3 14a8 8 0 0 1 0-4h2.9a17.6 17.6 0 0 0 0 4H4.3Z'
        + 'm.8 2h2.5c.3 1.2.8 2.4 1.3 3.4A8 8 0 0 1 5.1 16Zm2.5-8H5.1a8 8 0 0 1 3.8-3.4A15.6 15.6 0 0 0 7.6 8Z'
        + 'M12 19.9c-.6-.9-1.3-2.2-1.7-3.9h3.4c-.4 1.7-1.1 3-1.7 3.9ZM14.1 14H9.9a15.4 15.4 0 0 1 0-4h4.2a15.4 15.4 0 0 1 0 4Z'
        + 'm.9 5.4c.5-1 1-2.2 1.3-3.4h2.5a8 8 0 0 1-3.8 3.4Zm1.8-5.4a17.6 17.6 0 0 0 0-4h2.9a8 8 0 0 1 0 4h-2.9Z"/></svg>';

    function chrome() {
        var h = document.querySelector('[data-fg-header]');
        if (h) {
            h.outerHTML =
                '<header class="fg-header">'
                + '<div class="fg-logo">' + SHIELD + '<span data-i18n="brand">FamilyGuard</span></div>'
                + '<div class="fg-lang-wrap">' + GLOBE
                + '<select class="fg-lang" data-fg-lang data-i18n-aria="nav.lang" aria-label="Language"></select>'
                + '</div></header>';
        }

        var f = document.querySelector('[data-fg-footer]');
        if (f) {
            f.outerHTML =
                '<footer class="fg-footer">'
                + '<p><strong data-i18n="brand">FamilyGuard</strong></p>'
                + '<p data-i18n="footnote"></p>'
                + '<p><a href="privacy.html" data-i18n="nav.privacy">Privacy</a>'
                + ' · <a href="terms.html" data-i18n="nav.terms">Terms</a>'
                + ' · <a href="mailto:support@familyguard.app">support@familyguard.app</a></p>'
                + '</footer>';
        }
    }

    window.FG = {
        get: get,
        set: set,
        all: all,
        chrome: chrome,
        go: go,
        back: back,
        progress: progress,
        options: options,
        recommend: recommend,
        countryOptions: countryOptions,
        defaultCode: defaultCode,
        startTrial: startTrial,
        prices: prices,
        country: country,
        totalSteps: TOTAL_STEPS
    };

    // Botão "voltar" padrão em qualquer etapa.
    document.addEventListener('DOMContentLoaded', function () {
        var b = document.querySelector('[data-fg-back]');
        if (b) b.addEventListener('click', back);
    });
})();
