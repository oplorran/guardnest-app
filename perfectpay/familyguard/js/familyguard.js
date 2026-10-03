/**
 * FamilyGuard — lógica compartilhada do funil.
 *
 * Produto REAL de controle parental. Nada aqui é página-isca: o funil é a
 * própria oferta, então o caminho é linear e honesto (quiz → plano → teste).
 */
(function () {
    var STATE_KEY = 'fg_state';
    var TOTAL_STEPS = 7;

    // Mesma origem: o funil é servido pelo próprio backend.
    window.FG_API = location.origin;

    /**
     * Links de pagamento por plano. Enquanto vazios, o CTA cria a conta de
     * teste (7 dias, sem cartão) e manda o link de instalação por e-mail.
     * Preencha quando o produto tiver checkout ativo.
     */
    var CHECKOUT = {
        basic: 'https://go.centerpag.com/PPU38CQ7KHI',
        family: 'https://go.centerpag.com/PPU38CQAMBB',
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

    /**
     * Países do seletor de telefone: [ISO, DDI, exemplo de número local].
     *
     * O nome do país não está aqui de propósito — vem do próprio navegador,
     * via Intl.DisplayNames, já no idioma da pessoa. Traduzir 200 nomes à mão
     * em 6 idiomas daria mais erro do que ajuda.
     *
     * O exemplo serve para deixar claro que o DDI não se repete no campo, e
     * por isso segue o formato local de cada país.
     */
    var COUNTRIES = [
        ['AD', '376', '312 345'], ['AE', '971', '50 123 4567'], ['AF', '93', '70 123 4567'],
        ['AG', '1268', '464 1234'], ['AI', '1264', '235 1234'], ['AL', '355', '67 212 3456'],
        ['AM', '374', '77 123456'], ['AO', '244', '923 123 456'], ['AR', '54', '11 2345 6789'],
        ['AS', '1684', '733 1234'], ['AT', '43', '664 1234567'], ['AU', '61', '412 345 678'],
        ['AW', '297', '560 1234'], ['AX', '358', '41 2345678'], ['AZ', '994', '40 123 45 67'],
        ['BA', '387', '61 123 456'], ['BB', '1246', '250 1234'], ['BD', '880', '1812 345678'],
        ['BE', '32', '470 12 34 56'], ['BF', '226', '70 12 34 56'], ['BG', '359', '48 123 456'],
        ['BH', '973', '3600 1234'], ['BI', '257', '79 56 12 34'], ['BJ', '229', '90 01 12 34'],
        ['BL', '590', '690 30 1234'], ['BM', '1441', '370 1234'], ['BN', '673', '712 3456'],
        ['BO', '591', '71234567'], ['BQ', '599', '318 1234'], ['BR', '55', '11 96123 4567'],
        ['BS', '1242', '359 1234'], ['BT', '975', '17 12 34 56'], ['BW', '267', '71 123 456'],
        ['BY', '375', '29 491 19 11'], ['BZ', '501', '622 1234'], ['CA', '1', '(506) 234 5678'],
        ['CD', '243', '991 234 567'], ['CF', '236', '70 01 23 45'], ['CG', '242', '06 123 4567'],
        ['CH', '41', '78 123 45 67'], ['CI', '225', '01 23 45 67 89'], ['CK', '682', '71 234'],
        ['CL', '56', '9 6123 4567'], ['CM', '237', '6 71 23 45 67'], ['CN', '86', '131 2345 6789'],
        ['CO', '57', '321 1234567'], ['CR', '506', '8312 3456'], ['CU', '53', '5 1234567'],
        ['CV', '238', '991 12 34'], ['CW', '599', '9 518 1234'], ['CY', '357', '96 123456'],
        ['CZ', '420', '601 123 456'], ['DE', '49', '1512 3456789'], ['DJ', '253', '77 83 10 01'],
        ['DK', '45', '32 12 34 56'], ['DM', '1767', '225 1234'], ['DO', '1809', '234 5678'],
        ['DZ', '213', '551 23 45 67'], ['EC', '593', '99 123 4567'], ['EE', '372', '5123 4567'],
        ['EG', '20', '100 123 4567'], ['ER', '291', '7 123 456'], ['ES', '34', '612 34 56 78'],
        ['ET', '251', '91 123 4567'], ['FI', '358', '41 2345678'], ['FJ', '679', '701 2345'],
        ['FK', '500', '51234'], ['FM', '691', '350 1234'], ['FO', '298', '211234'],
        ['FR', '33', '6 12 34 56 78'], ['GA', '241', '06 03 12 34'], ['GB', '44', '7400 123456'],
        ['GD', '1473', '403 1234'], ['GE', '995', '555 12 34 56'], ['GF', '594', '694 20 1234'],
        ['GG', '44', '7781 123456'], ['GH', '233', '23 123 4567'], ['GI', '350', '57123456'],
        ['GL', '299', '22 12 34'], ['GM', '220', '301 2345'], ['GN', '224', '601 12 34 56'],
        ['GP', '590', '690 30 1234'], ['GQ', '240', '222 123 456'], ['GR', '30', '691 234 5678'],
        ['GT', '502', '5123 4567'], ['GU', '1671', '300 1234'], ['GW', '245', '955 012 345'],
        ['GY', '592', '609 1234'], ['HK', '852', '5123 4567'], ['HN', '504', '9123 4567'],
        ['HR', '385', '92 123 4567'], ['HT', '509', '34 10 1234'], ['HU', '36', '20 123 4567'],
        ['ID', '62', '812 345 678'], ['IE', '353', '85 012 3456'], ['IL', '972', '50 241 2345'],
        ['IM', '44', '7924 123456'], ['IN', '91', '81234 56789'], ['IO', '246', '380 1234'],
        ['IQ', '964', '791 234 5678'], ['IR', '98', '912 345 6789'], ['IS', '354', '611 1234'],
        ['IT', '39', '312 345 6789'], ['JE', '44', '7797 712345'], ['JM', '1876', '210 1234'],
        ['JO', '962', '7 9012 3456'], ['JP', '81', '90 1234 5678'], ['KE', '254', '712 123456'],
        ['KG', '996', '700 123 456'], ['KH', '855', '91 234 567'], ['KI', '686', '72012345'],
        ['KM', '269', '321 23 45'], ['KN', '1869', '765 2917'], ['KP', '850', '192 123 4567'],
        ['KR', '82', '10 1234 5678'], ['KW', '965', '500 12345'], ['KY', '1345', '323 1234'],
        ['KZ', '7', '771 000 9998'], ['LA', '856', '20 23 123 456'], ['LB', '961', '71 123 456'],
        ['LC', '1758', '284 5678'], ['LI', '423', '660 234 567'], ['LK', '94', '71 234 5678'],
        ['LR', '231', '77 012 3456'], ['LS', '266', '5012 3456'], ['LT', '370', '612 34567'],
        ['LU', '352', '628 123 456'], ['LV', '371', '21 234 567'], ['LY', '218', '91 234 5678'],
        ['MA', '212', '650 123456'], ['MC', '377', '6 12 34 56 78'], ['MD', '373', '621 12 345'],
        ['ME', '382', '67 622 901'], ['MF', '590', '690 30 1234'], ['MG', '261', '32 12 345 67'],
        ['MH', '692', '235 1234'], ['MK', '389', '72 345 678'], ['ML', '223', '65 01 23 45'],
        ['MM', '95', '9 212 3456'], ['MN', '976', '8812 3456'], ['MO', '853', '6612 3456'],
        ['MP', '1670', '234 5678'], ['MQ', '596', '696 20 1234'], ['MR', '222', '22 12 34 56'],
        ['MS', '1664', '492 3456'], ['MT', '356', '9696 1234'], ['MU', '230', '5251 2345'],
        ['MV', '960', '771 2345'], ['MW', '265', '991 23 45 67'], ['MX', '52', '222 123 4567'],
        ['MY', '60', '12 345 6789'], ['MZ', '258', '82 123 4567'], ['NA', '264', '81 123 4567'],
        ['NC', '687', '75 12 34'], ['NE', '227', '93 12 34 56'], ['NF', '672', '3 81234'],
        ['NG', '234', '802 123 4567'], ['NI', '505', '8123 4567'], ['NL', '31', '6 12345678'],
        ['NO', '47', '406 12 345'], ['NP', '977', '984 1234567'], ['NR', '674', '555 1234'],
        ['NU', '683', '888 4012'], ['NZ', '64', '21 123 4567'], ['OM', '968', '9212 3456'],
        ['PA', '507', '6001 2345'], ['PE', '51', '912 345 678'], ['PF', '689', '87 12 34 56'],
        ['PG', '675', '7012 3456'], ['PH', '63', '905 123 4567'], ['PK', '92', '301 2345678'],
        ['PL', '48', '512 345 678'], ['PM', '508', '55 12 34'], ['PR', '1787', '234 5678'],
        ['PS', '970', '599 123 456'], ['PT', '351', '912 345 678'], ['PW', '680', '620 1234'],
        ['PY', '595', '961 456789'], ['QA', '974', '3312 3456'], ['RE', '262', '692 12 34 56'],
        ['RO', '40', '712 034 567'], ['RS', '381', '60 1234567'], ['RU', '7', '912 345 67 89'],
        ['RW', '250', '720 123 456'], ['SA', '966', '51 234 5678'], ['SB', '677', '74 21234'],
        ['SC', '248', '2 510 123'], ['SD', '249', '91 123 1234'], ['SE', '46', '70 123 45 67'],
        ['SG', '65', '8123 4567'], ['SH', '290', '51234'], ['SI', '386', '31 234 567'],
        ['SJ', '47', '412 34 567'], ['SK', '421', '912 123 456'], ['SL', '232', '25 123456'],
        ['SM', '378', '66 66 12 12'], ['SN', '221', '70 123 45 67'], ['SO', '252', '90 792 6666'],
        ['SR', '597', '741 2345'], ['SS', '211', '977 123 456'], ['ST', '239', '981 2345'],
        ['SV', '503', '7012 3456'], ['SX', '1721', '520 5678'], ['SY', '963', '944 567 890'],
        ['SZ', '268', '7612 3456'], ['TC', '1649', '231 1234'], ['TD', '235', '63 01 23 45'],
        ['TG', '228', '90 11 23 45'], ['TH', '66', '81 234 5678'], ['TJ', '992', '917 12 3456'],
        ['TK', '690', '7290'], ['TL', '670', '7721 2345'], ['TM', '993', '66 12 34 56'],
        ['TN', '216', '20 123 456'], ['TO', '676', '771 5123'], ['TR', '90', '501 234 56 78'],
        ['TT', '1868', '291 1234'], ['TV', '688', '90 1234'], ['TW', '886', '912 345 678'],
        ['TZ', '255', '621 234 567'], ['UA', '380', '50 123 4567'], ['UG', '256', '712 345678'],
        ['US', '1', '(201) 555 0123'], ['UY', '598', '94 231 234'], ['UZ', '998', '91 234 56 78'],
        ['VA', '39', '312 345 6789'], ['VC', '1784', '430 1234'], ['VE', '58', '412 1234567'],
        ['VG', '1284', '300 1234'], ['VI', '1340', '642 1234'], ['VN', '84', '91 234 56 78'],
        ['VU', '678', '591 2345'], ['WF', '681', '50 12 34'], ['WS', '685', '72 12345'],
        ['XK', '383', '43 201 234'], ['YE', '967', '712 345 678'], ['YT', '262', '639 01 23 45'],
        ['ZA', '27', '71 123 4567'], ['ZM', '260', '95 5123456'], ['ZW', '263', '71 234 5678']
    ];

    var byIso = null;

    function countryIndex() {
        if (byIso) return byIso;
        byIso = {};
        COUNTRIES.forEach(function (c) { byIso[c[0]] = c; });
        return byIso;
    }

    /** Nome do país no idioma ativo; sem suporte do navegador, fica o ISO. */
    function regionName(iso) {
        try {
            var lang = (window.FGI18N && window.FGI18N.lang) || 'en';
            return new Intl.DisplayNames([lang], { type: 'region' }).of(iso) || iso;
        } catch (e) {
            return iso;
        }
    }

    /** Options do seletor, em ordem alfabética do idioma ativo. */
    function countryOptions() {
        var lang = (window.FGI18N && window.FGI18N.lang) || 'en';
        var list = COUNTRIES.map(function (c) {
            return { iso: c[0], code: c[1], name: regionName(c[0]) };
        });

        list.sort(function (a, b) {
            try { return a.name.localeCompare(b.name, lang); }
            catch (e) { return a.name < b.name ? -1 : 1; }
        });

        return list.map(function (c) {
            return '<option value="' + c.iso + '">' + c.name + ' +' + c.code + '</option>';
        }).join('');
    }

    function dialCode(iso) {
        var c = countryIndex()[iso];
        return c ? '+' + c[1] : '';
    }

    function phoneExample(iso) {
        var c = countryIndex()[iso];
        return c ? c[2] : '';
    }

    /**
     * Faixa de dígitos aceita para o país, deduzida do exemplo com folga de 3
     * para os dois lados — há país com celular de 8 e de 9 dígitos ao mesmo
     * tempo. A folga é generosa de propósito: recusar um número real custa
     * mais caro do que aceitar um errado, que no pior caso é um lead morto.
     */
    function phoneRange(iso) {
        var n = phoneExample(iso).replace(/\D/g, '').length || 9;
        return { min: Math.max(4, n - 3), max: Math.min(14, n + 3) };
    }

    /** País sugerido: o de verdade, pelo IP; sem ele, o mais provável do idioma. */
    function defaultCountry() {
        var cc = country();
        if (cc && countryIndex()[cc]) return cc;
        var byLang = { pt: 'BR', es: 'ES', fr: 'FR', it: 'IT', de: 'DE', en: 'US' };
        return byLang[(window.FGI18N && window.FGI18N.lang) || 'en'] || 'US';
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
        + '<path d="M12 3c-4.7 0-8.5 3.4-8.5 7.6 0 2.4 1.3 4.6 3.4 6l-.8 3.2c-.1.4.3.7.7.5l3.6-1.8c.5.1 1 .2 1.6.2'
        + ' 4.7 0 8.5-3.4 8.5-7.6S16.7 3 12 3Z"/></svg>';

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
                + '<div class="fg-logo">' + SHIELD + '<span data-i18n="brand">Whats Spy</span></div>'
                + '<div class="fg-lang-wrap">' + GLOBE
                + '<select class="fg-lang" data-fg-lang data-i18n-aria="nav.lang" aria-label="Language"></select>'
                + '</div></header>';
        }

        var f = document.querySelector('[data-fg-footer]');
        if (f) {
            f.outerHTML =
                '<footer class="fg-footer">'
                + '<p><strong data-i18n="brand">Whats Spy</strong></p>'
                + '<p data-i18n="footnote"></p>'
                + '<p><a href="privacy.html" data-i18n="nav.privacy">Privacy</a>'
                + ' · <a href="terms.html" data-i18n="nav.terms">Terms</a>'
                + ' · <a href="mailto:suportwhatsdetect@gmail.com">suportwhatsdetect@gmail.com</a></p>'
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
        defaultCountry: defaultCountry,
        dialCode: dialCode,
        phoneExample: phoneExample,
        phoneRange: phoneRange,
        resolveCountry: resolveCountry,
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
