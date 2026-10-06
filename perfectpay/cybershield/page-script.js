// ── i18n dos widgets de artigo (índice, salvar, reações, toasts) ──
// A página já é estática no idioma certo; estes textos são injetados por JS,
// então precisam seguir o mesmo idioma (data-cs-lang / <html lang>).
var PS_LANG = (function () {
    var el = document.documentElement;
    var l = (el.getAttribute('data-cs-lang') || el.getAttribute('lang') || 'pt').toLowerCase().slice(0, 2);
    return ['pt', 'en', 'es', 'fr', 'it', 'de'].indexOf(l) >= 0 ? l : 'pt';
})();
var PS_T = {
    sending:      { pt: 'Enviando...', en: 'Sending...', es: 'Enviando...', fr: 'Envoi...', it: 'Invio...', de: 'Senden...' },
    sent:         { pt: 'Mensagem enviada!', en: 'Message sent!', es: '¡Mensaje enviado!', fr: 'Message envoyé !', it: 'Messaggio inviato!', de: 'Nachricht gesendet!' },
    sendError:    { pt: 'Tente novamente', en: 'Please try again', es: 'Inténtalo de nuevo', fr: 'Réessayez', it: 'Riprova', de: 'Bitte erneut versuchen' },
    subscribed:   { pt: 'Inscrito!', en: 'Subscribed!', es: '¡Suscrito!', fr: 'Inscrit !', it: 'Iscritto!', de: 'Angemeldet!' },
    copied:       { pt: 'Copiado!', en: 'Copied!', es: '¡Copiado!', fr: 'Copié !', it: 'Copiato!', de: 'Kopiert!' },
    inThisArticle:{ pt: 'Neste Artigo', en: 'In This Article', es: 'En Este Artículo', fr: 'Dans cet article', it: 'In questo articolo', de: 'In diesem Artikel' },
    openIndex:    { pt: 'Abrir índice', en: 'Open index', es: 'Abrir índice', fr: 'Ouvrir le sommaire', it: 'Apri indice', de: 'Inhalt öffnen' },
    saveArticle:  { pt: 'Salvar artigo', en: 'Save article', es: 'Guardar artículo', fr: 'Enregistrer l\u2019article', it: 'Salva articolo', de: 'Artikel speichern' },
    saved:        { pt: 'Salvo', en: 'Saved', es: 'Guardado', fr: 'Enregistré', it: 'Salvato', de: 'Gespeichert' },
    saveForLater: { pt: 'Salvar para depois', en: 'Save for later', es: 'Guardar para después', fr: 'Enregistrer pour plus tard', it: 'Salva per dopo', de: 'Für später speichern' },
    removed:      { pt: 'Artigo removido', en: 'Article removed', es: 'Artículo eliminado', fr: 'Article retiré', it: 'Articolo rimosso', de: 'Artikel entfernt' },
    savedToast:   { pt: 'Artigo salvo!', en: 'Article saved!', es: '¡Artículo guardado!', fr: 'Article enregistré !', it: 'Articolo salvato!', de: 'Artikel gespeichert!' },
    readTime:     { pt: 'min de leitura', en: 'min read', es: 'min de lectura', fr: 'min de lecture', it: 'min di lettura', de: 'Min. Lesezeit' },
    rateQ:        { pt: 'O que achou deste artigo?', en: 'What did you think of this article?', es: '¿Qué te pareció este artículo?', fr: 'Qu\u2019avez-vous pensé de cet article ?', it: 'Cosa ne pensi di questo articolo?', de: 'Wie fanden Sie diesen Artikel?' },
    rUseful:      { pt: 'Útil', en: 'Useful', es: 'Útil', fr: 'Utile', it: 'Utile', de: 'Nützlich' },
    rLove:        { pt: 'Amei', en: 'Loved it', es: 'Me encantó', fr: 'J\u2019adore', it: 'Adorato', de: 'Super' },
    rInteresting: { pt: 'Interessante', en: 'Interesting', es: 'Interesante', fr: 'Intéressant', it: 'Interessante', de: 'Interessant' },
    rImportant:   { pt: 'Importante', en: 'Important', es: 'Importante', fr: 'Important', it: 'Importante', de: 'Wichtig' },
    statsSources: {
        pt: 'Fontes e metodologia: os números são estimativas agregadas a partir de relatórios públicos (FTC, Kaspersky, Verizon DBIR e agências nacionais de cibersegurança). São indicativos e podem variar por região e ano.',
        en: 'Sources & methodology: figures are aggregated estimates compiled from public reports (FTC, Kaspersky, Verizon DBIR and national cybersecurity agencies). They are indicative and may vary by region and year.',
        es: 'Fuentes y metodología: las cifras son estimaciones agregadas a partir de informes públicos (FTC, Kaspersky, Verizon DBIR y agencias nacionales de ciberseguridad). Son indicativas y pueden variar por región y año.',
        fr: 'Sources et méthodologie : les chiffres sont des estimations agrégées à partir de rapports publics (FTC, Kaspersky, Verizon DBIR et agences nationales de cybersécurité). Ils sont indicatifs et peuvent varier selon la région et l’année.',
        it: 'Fonti e metodologia: i dati sono stime aggregate da report pubblici (FTC, Kaspersky, Verizon DBIR e agenzie nazionali di cybersicurezza). Sono indicativi e possono variare per regione e anno.',
        de: 'Quellen und Methodik: Die Zahlen sind aggregierte Schätzungen aus öffentlichen Berichten (FTC, Kaspersky, Verizon DBIR und nationale Cybersicherheitsbehörden). Sie sind Richtwerte und können je nach Region und Jahr variieren.'
    },
    legalPublishedBy: {
        pt: 'Este site é publicado por <strong>Logus Empreendimentos Digitais LLC</strong>, uma sociedade de responsabilidade limitada constituída em Wyoming (EUA), no âmbito do seu projeto de educação em segurança digital CyberShield.',
        en: 'This site is published by <strong>Logus Empreendimentos Digitais LLC</strong>, a limited liability company organized in Wyoming (USA), as part of its CyberShield digital-security education project.',
        es: 'Este sitio es publicado por <strong>Logus Empreendimentos Digitais LLC</strong>, una sociedad de responsabilidad limitada constituida en Wyoming (EE. UU.), dentro de su proyecto de educación en seguridad digital CyberShield.',
        fr: 'Ce site est publié par <strong>Logus Empreendimentos Digitais LLC</strong>, une société à responsabilité limitée constituée au Wyoming (États-Unis), dans le cadre de son projet d’éducation à la sécurité numérique CyberShield.',
        it: 'Questo sito è pubblicato da <strong>Logus Empreendimentos Digitais LLC</strong>, una società a responsabilità limitata costituita nel Wyoming (USA), nell’ambito del suo progetto di educazione alla sicurezza digitale CyberShield.',
        de: 'Diese Website wird von <strong>Logus Empreendimentos Digitais LLC</strong> herausgegeben, einer in Wyoming (USA) gegründeten Gesellschaft mit beschränkter Haftung, im Rahmen ihres CyberShield-Projekts zur Aufklärung über digitale Sicherheit.'
    },
    legalAddress: {
        pt: 'Endereço do escritório principal:',
        en: 'Principal office address:',
        es: 'Dirección de la oficina principal:',
        fr: 'Adresse du siège principal :',
        it: 'Indirizzo della sede principale:',
        de: 'Anschrift des Hauptsitzes:'
    },
    legalQuestions: {
        pt: 'Dúvidas sobre estes termos:',
        en: 'Questions about these terms:',
        es: 'Dudas sobre estos términos:',
        fr: 'Questions sur ces conditions :',
        it: 'Domande su questi termini:',
        de: 'Fragen zu diesen Bedingungen:'
    },
    cookieMsg:    { pt: 'Usamos cookies para melhorar sua experiência e analisar o tráfego.', en: 'We use cookies to improve your experience and analyze traffic.', es: 'Usamos cookies para mejorar tu experiencia y analizar el tráfico.', fr: 'Nous utilisons des cookies pour améliorer votre expérience et analyser le trafic.', it: 'Usiamo i cookie per migliorare la tua esperienza e analizzare il traffico.', de: 'Wir verwenden Cookies, um Ihr Erlebnis zu verbessern und den Datenverkehr zu analysieren.' },
    cookieAccept: { pt: 'Aceitar', en: 'Accept', es: 'Aceptar', fr: 'Accepter', it: 'Accetta', de: 'Akzeptieren' },
    cookiePrivacy:{ pt: 'Política de Privacidade', en: 'Privacy Policy', es: 'Política de Privacidad', fr: 'Politique de confidentialité', it: 'Informativa sulla privacy', de: 'Datenschutzerklärung' },
    updatedOn:    { pt: 'Última atualização:', en: 'Last updated:', es: 'Última actualización:', fr: 'Dernière mise à jour :', it: 'Ultimo aggiornamento:', de: 'Zuletzt aktualisiert:' }
};
function psT(k) { return (PS_T[k] && (PS_T[k][PS_LANG] || PS_T[k].en)) || k; }

// Analytics proprio (pageview) + fontes nas estatisticas + operador nas legais.
function initCsExtras() {
    try {
        // 1) Pageview beacon (sem terceiros). GA4 oficial, se houver, e injetado no <head>.
        var payload = JSON.stringify({ path: location.pathname, lang: PS_LANG, ref: document.referrer || '' });
        if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/cs/hit', new Blob([payload], { type: 'application/json' }));
        } else {
            fetch('/api/cs/hit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(function () {});
        }

        var p = location.pathname.toLowerCase();
        var container = document.querySelector('main .container') ||
            document.querySelector('.page-content .container') ||
            document.querySelector('.container');

        // 2) Estatisticas: nota de fontes/metodologia.
        if (/statistic|estatistic|estadistic/.test(p) && container && !document.querySelector('.cs-sources')) {
            var s = document.createElement('p');
            s.className = 'cs-sources';
            s.style.cssText = 'margin:40px auto 0;max-width:820px;font-size:.82rem;line-height:1.6;color:var(--text-muted);text-align:center';
            s.textContent = psT('statsSources');
            container.appendChild(s);
        }

        // 3) Legais: identidade da empresa (LLC) + endereço + contato por domínio.
        if (/(terms|termos|terminos|privacy|privacid|disclaimer)/.test(p) && container && !document.querySelector('.cs-legal-operator')) {
            var host = (location.hostname || '').replace(/^www\./, '');
            var email = 'support@' + host;
            var op = document.createElement('div');
            op.className = 'cs-legal-operator';
            op.style.cssText = 'margin:40px 0 0;padding-top:20px;border-top:1px solid var(--border);font-size:.9rem;line-height:1.7;color:var(--text-secondary)';
            op.innerHTML = '<p style="margin:0 0 8px">' + psT('legalPublishedBy') + '</p>' +
                '<p style="margin:0 0 8px">' + psT('legalAddress') + ' 2335 E. Atlantic Blvd, Ste 200, Pompano Beach, FL 33062, USA.</p>' +
                '<p style="margin:0">' + psT('legalQuestions') + ' <a href="mailto:' + email + '" style="color:var(--primary)">' + email + '</a></p>';
            container.appendChild(op);
        }
        // 4) Rodape: menciona a empresa (coerencia legal) uma vez.
        document.querySelectorAll('.copyright, .footer-bottom .copyright, footer .copyright').forEach(function (c) {
            if (c && c.textContent.indexOf('Logus') === -1) {
                c.textContent = c.textContent.replace(/\s*$/, '') + ' · Logus Empreendimentos Digitais LLC';
            }
        });
    } catch (e) {}
}

// Banner de consentimento de cookies (uma vez; grava cookie no aceite).
function initCookieConsent() {
    try {
        if (document.cookie.indexOf('cs_consent=1') !== -1) return;
        if (document.getElementById('cs-consent')) return;
        var bar = document.createElement('div');
        bar.id = 'cs-consent';
        bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#0f172a;color:#e2e8f0;padding:14px 18px;display:flex;gap:14px;align-items:center;justify-content:center;flex-wrap:wrap;box-shadow:0 -2px 14px rgba(0,0,0,.3);font-size:.9rem;line-height:1.5';
        bar.innerHTML = '<span style="max-width:720px">' + psT('cookieMsg') +
            ' <a href="/privacy" style="color:#60a5fa;text-decoration:underline">' + psT('cookiePrivacy') + '</a></span>' +
            '<button type="button" style="background:#2563eb;color:#fff;border:0;border-radius:8px;padding:9px 20px;font-weight:700;cursor:pointer;white-space:nowrap">' + psT('cookieAccept') + '</button>';
        bar.querySelector('button').addEventListener('click', function () {
            try { document.cookie = 'cs_consent=1; path=/; max-age=' + (365 * 24 * 3600) + '; samesite=lax'; } catch (e) {}
            bar.remove();
        });
        document.body.appendChild(bar);
    } catch (e) {}
}

// "Última atualização" visível nos artigos — lê o <meta name="cs-updated"> que o
// servidor injeta (data real do arquivo). Sem editar os 70 artigos.
function initLastUpdated() {
    try {
        var meta = document.querySelector('meta[name="cs-updated"]');
        if (!meta || document.querySelector('.cs-updated')) return;
        var iso = meta.getAttribute('content'); if (!iso) return;
        var d = new Date(iso + 'T00:00:00');
        if (isNaN(d.getTime())) return;
        var loc = PS_LANG === 'pt' ? 'pt-BR' : PS_LANG;
        var txt = psT('updatedOn') + ' ' + d.toLocaleDateString(loc, { year: 'numeric', month: 'long', day: 'numeric' });
        var h1 = document.querySelector('.article-body h1') || document.querySelector('.page-content h1') ||
                 document.querySelector('article h1') || document.querySelector('h1');
        if (!h1 || !h1.parentNode) return;
        var el = document.createElement('div');
        el.className = 'cs-updated';
        el.style.cssText = 'font-size:.82rem;color:var(--text-muted,#94a3b8);margin:6px 0 18px';
        el.innerHTML = '<i class="far fa-clock"></i> ' + txt;
        h1.parentNode.insertBefore(el, h1.nextSibling);
    } catch (e) {}
}

document.addEventListener('DOMContentLoaded', () => {
    initCsIdentity();
    initCsExtras();
    initCookieConsent();
    initLastUpdated();
    initAccordion();
    initSmoothScroll();
    initQuickNavHighlight();
    initContactForm();
    initTableOfContents();

    const isArticlePage = document.querySelector('.article-body') ||
                          document.querySelector('.page-content');
    if (isArticlePage) {
        initReadingProgress();
        initBookmarks();
        initReadingTime();
    }

    if (document.querySelector('.article-body')) {
        initReactions();
    }
});

// Identidade coerente por domínio + remoção de "tells" (VIP/redes falsas).
function initCsIdentity() {
    try {
        var host = (location.hostname || '').replace(/^www\./, '');
        var email = 'support@' + host;

        // 1) Botão "VIP Area" (recurso inexistente) — remove em qualquer idioma.
        document.querySelectorAll('.nav-actions .btn-primary, .nav-actions a.btn-primary, .nav-actions button').forEach(function (el) {
            var t = (el.textContent || '').toLowerCase();
            if (t.indexOf('vip') !== -1) el.remove();
        });

        // 2) Redes sociais falsas (links para "#"): remove a secao inteira.
        document.querySelectorAll('.social-links').forEach(function (box) {
            var links = box.querySelectorAll('a');
            var dead = Array.prototype.filter.call(links, function (a) {
                var h = a.getAttribute('href') || '';
                return h === '' || h === '#';
            });
            if (links.length && dead.length === links.length) {
                var section = box.closest('.content-section') || box;
                section.remove();
            }
        });

        // 2b) Remove menções ao "VIP" em textos (FAQ etc.) — recurso inexistente.
        document.querySelectorAll('.accordion-content p, .faq-answer, p').forEach(function (el) {
            if (!el.children.length && /VIP/.test(el.textContent)) {
                // tira só a frase que fala de VIP, mantém o resto
                el.textContent = el.textContent.replace(/(^|\s)[^.!?]*VIP[^.!?]*[.!?]/g, '').replace(/\s{2,}/g, ' ').trim();
            }
        });

        // 3) E-mail de suporte coerente com o domínio atual.
        document.querySelectorAll('[data-cs-email]').forEach(function (el) {
            el.textContent = email;
            if (el.tagName === 'A') el.setAttribute('href', 'mailto:' + email);
        });
        // Na página de contato, mostra o e-mail acima do formulário.
        var form = document.getElementById('contactForm');
        if (form && !document.querySelector('.cs-contact-email')) {
            var p = document.createElement('p');
            p.className = 'cs-contact-email';
            p.style.cssText = 'margin:0 0 16px;font-size:.95rem;color:var(--text-secondary)';
            p.innerHTML = '<i class="fas fa-envelope" style="color:var(--primary);margin-right:8px"></i>' +
                '<a href="mailto:' + email + '" style="color:inherit">' + email + '</a>';
            form.parentNode.insertBefore(p, form);
        }
    } catch (e) {}
}

function csPostContact(payload) {
    return fetch('/api/cs/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    }).then(r => r.ok ? r.json() : Promise.reject(r.status));
}

function initContactForm() {
    // Formulário de contato completo (nome/email/assunto/mensagem) — envio REAL.
    const form = document.getElementById('contactForm');
    if (form && !form.__csWired) {
        form.__csWired = true;
        form.addEventListener('submit', (e) => {
            e.preventDefault();
            const button = form.querySelector('button[type="submit"]');
            const originalText = button.innerHTML;
            button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + psT('sending');
            button.disabled = true;
            const data = {
                type: 'contact',
                name: (form.querySelector('[name="name"]') || {}).value || '',
                email: (form.querySelector('[name="email"]') || {}).value || '',
                subject: (form.querySelector('[name="subject"]') || {}).value || '',
                message: (form.querySelector('[name="message"]') || {}).value || '',
                lang: PS_LANG
            };
            csPostContact(data).then(() => {
                button.innerHTML = '<i class="fas fa-check"></i> ' + psT('sent');
                button.style.background = '#10b981';
                form.reset();
            }).catch(() => {
                button.innerHTML = '<i class="fas fa-exclamation-triangle"></i> ' + psT('sendError');
                button.style.background = '#ef4444';
            }).finally(() => {
                setTimeout(() => {
                    button.innerHTML = originalText;
                    button.style.background = '';
                    button.disabled = false;
                }, 3000);
            });
        });
    }

    // Formulários de newsletter (só e-mail) — inscrição REAL.
    document.querySelectorAll('.newsletter-form:not(.contact-form)').forEach((nf) => {
        if (nf.__csWired) return;
        nf.__csWired = true;
        nf.addEventListener('submit', (e) => {
            e.preventDefault();
            const emailEl = nf.querySelector('input[type="email"], input[name="email"]');
            const button = nf.querySelector('button[type="submit"], button');
            if (!emailEl || !button) return;
            const originalText = button.innerHTML;
            button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + psT('sending');
            button.disabled = true;
            csPostContact({ type: 'newsletter', email: emailEl.value || '', lang: PS_LANG }).then(() => {
                button.innerHTML = '<i class="fas fa-check"></i> ' + psT('subscribed');
                button.style.background = '#10b981';
                nf.reset();
            }).catch(() => {
                button.innerHTML = '<i class="fas fa-exclamation-triangle"></i> ' + psT('sendError');
                button.style.background = '#ef4444';
            }).finally(() => {
                setTimeout(() => {
                    button.innerHTML = originalText;
                    button.style.background = '';
                    button.disabled = false;
                }, 3000);
            });
        });
    });
}

function initAccordion() {
    const accordionItems = document.querySelectorAll('.accordion-item');
    if (accordionItems.length === 0) return;
    
    accordionItems.forEach(item => {
        const header = item.querySelector('.accordion-header');
        if (!header) return;
        
        header.addEventListener('click', () => {
            accordionItems.forEach(otherItem => {
                if (otherItem !== item) {
                    otherItem.classList.remove('active');
                }
            });
            
            item.classList.toggle('active');
        });
    });
    
    if (accordionItems.length > 0 && accordionItems.length <= 10) {
        accordionItems[0].classList.add('active');
    }
}

function initSmoothScroll() {
    const quickNavLinks = document.querySelectorAll('.quick-nav-item');
    if (quickNavLinks.length === 0) return;
    
    quickNavLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = link.getAttribute('href');
            const targetElement = document.querySelector(targetId);
            
            if (targetElement) {
                const quickNav = document.querySelector('.quick-nav');
                const navbar = document.querySelector('.navbar');
                const quickNavHeight = quickNav ? quickNav.offsetHeight : 0;
                const navbarHeight = navbar ? navbar.offsetHeight : 0;
                const offset = targetElement.offsetTop - quickNavHeight - navbarHeight - 20;
                
                window.scrollTo({
                    top: offset,
                    behavior: 'smooth'
                });
            }
        });
    });
}

function initQuickNavHighlight() {
    const sections = document.querySelectorAll('.content-section[id]');
    const quickNavItems = document.querySelectorAll('.quick-nav-item');
    
    if (sections.length === 0 || quickNavItems.length === 0) return;
    
    window.addEventListener('scroll', () => {
        const scrollY = window.scrollY + 200;
        
        sections.forEach(section => {
            const sectionTop = section.offsetTop;
            const sectionHeight = section.offsetHeight;
            const sectionId = section.getAttribute('id');
            
            if (scrollY >= sectionTop && scrollY < sectionTop + sectionHeight) {
                quickNavItems.forEach(item => {
                    item.classList.remove('active');
                    if (item.getAttribute('href') === `#${sectionId}`) {
                        item.classList.add('active');
                    }
                });
            }
        });
    });
}

function copyToClipboard(text, button) {
    navigator.clipboard.writeText(text).then(() => {
        const originalText = button.innerHTML;
        button.innerHTML = '<i class="fas fa-check"></i> ' + psT('copied');
        button.classList.add('copied');
        
        setTimeout(() => {
            button.innerHTML = originalText;
            button.classList.remove('copied');
        }, 2000);
    });
}

function slugify(text) {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
}

function initTableOfContents() {
    const articleContent = document.querySelector('.article-body .article-content');
    if (!articleContent) return;

    const headings = articleContent.querySelectorAll('h2, h3');
    if (headings.length < 3) return;

    const tocItems = [];
    headings.forEach((h, i) => {
        if (!h.id) {
            h.id = slugify(h.textContent) || `section-${i + 1}`;
        }
        tocItems.push({
            tag: h.tagName.toLowerCase(),
            text: h.textContent,
            id: h.id
        });
    });

    const toc = document.createElement('div');
    toc.className = 'article-toc';
    toc.innerHTML = `
        <h4><i class="fas fa-bookmark"></i> ${psT('inThisArticle')}</h4>
        <ul class="toc-list"></ul>
    `;

    const tocList = toc.querySelector('.toc-list');
    tocItems.forEach(item => {
        const li = document.createElement('li');
        li.className = item.tag === 'h3' ? 'toc-h3' : '';
        li.innerHTML = `<a href="#${item.id}">${item.text}</a>`;
        tocList.appendChild(li);
    });

    articleContent.parentNode.insertBefore(toc, articleContent);

    const tocLinks = toc.querySelectorAll('.toc-list a');

    tocLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const target = document.querySelector(link.getAttribute('href'));
            if (target) {
                const offset = target.offsetTop - 100;
                window.scrollTo({ top: offset, behavior: 'smooth' });
            }
        });
    });

    const tocToggle = document.createElement('button');
    tocToggle.className = 'article-toc-toggle';
    tocToggle.setAttribute('aria-label', psT('openIndex'));
    tocToggle.innerHTML = '<i class="fas fa-list"></i> ' + psT('inThisArticle');
    toc.insertBefore(tocToggle, toc.firstChild);
    tocToggle.style.display = 'none';

    function updateActiveSection() {
        const scrollY = window.scrollY + 150;
        let activeId = null;
        headings.forEach(h => {
            if (h.offsetTop <= scrollY) activeId = h.id;
        });
        tocLinks.forEach(link => {
            link.classList.toggle('active', link.getAttribute('href') === `#${activeId}`);
        });
    }

    window.addEventListener('scroll', updateActiveSection);
    updateActiveSection();

    if (window.innerWidth <= 768) {
        toc.classList.add('toc-collapsible');
        tocToggle.style.display = 'flex';
        tocToggle.addEventListener('click', () => toc.classList.toggle('toc-open'));
    }
}

function initBookmarks() {
    const articleBody = document.querySelector('.article-body');
    if (!articleBody) return;

    const STORAGE_KEY = 'savedArticles';

    function getSavedArticles() {
        try {
            const data = localStorage.getItem(STORAGE_KEY);
            return data ? JSON.parse(data) : [];
        } catch {
            return [];
        }
    }

    function isArticleSaved(url) {
        return getSavedArticles().some(a => a.url === url);
    }

    function saveArticle(url, title) {
        const articles = getSavedArticles();
        if (articles.some(a => a.url === url)) return;
        articles.push({ url, title, savedAt: Date.now() });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(articles));
    }

    function removeArticle(url) {
        const articles = getSavedArticles().filter(a => a.url !== url);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(articles));
    }

    function showToast(message) {
        let toast = document.querySelector('.toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.className = 'toast';
            document.body.appendChild(toast);
        }
        toast.textContent = message;
        toast.classList.add('visible');
        setTimeout(() => toast.classList.remove('visible'), 2500);
    }

    const url = window.location.href;
    const title = document.title;

    const bookmarkBtn = document.createElement('button');
    bookmarkBtn.className = 'bookmark-btn' + (isArticleSaved(url) ? ' saved' : '');
    bookmarkBtn.setAttribute('aria-label', psT('saveArticle'));
    bookmarkBtn.innerHTML = isArticleSaved(url)
        ? '<i class="fas fa-bookmark"></i> ' + psT('saved')
        : '<i class="far fa-bookmark"></i> ' + psT('saveForLater');

    bookmarkBtn.addEventListener('click', () => {
        if (isArticleSaved(url)) {
            removeArticle(url);
            bookmarkBtn.classList.remove('saved');
            bookmarkBtn.innerHTML = '<i class="far fa-bookmark"></i> ' + psT('saveForLater');
            showToast(psT('removed'));
        } else {
            saveArticle(url, title);
            bookmarkBtn.classList.add('saved');
            bookmarkBtn.innerHTML = '<i class="fas fa-bookmark"></i> ' + psT('saved');
            showToast(psT('savedToast'));
        }
    });

    const shareButtons = articleBody.querySelector('.share-buttons');
    if (shareButtons) {
        shareButtons.insertBefore(bookmarkBtn, shareButtons.firstChild);
    } else {
        const articleContent = articleBody.querySelector('.article-content');
        if (articleContent) {
            const wrapper = document.createElement('div');
            wrapper.className = 'share-buttons';
            wrapper.style.marginTop = '24px';
            wrapper.appendChild(bookmarkBtn);
            articleContent.appendChild(wrapper);
        }
    }
}

function initReadingTime() {
    const articleContent = document.querySelector('.article-body .article-content');
    if (!articleContent) return;

    const text = articleContent.innerText || articleContent.textContent || '';
    const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
    const minutes = Math.max(1, Math.ceil(wordCount / 200));

    const readTimeEl = document.querySelector('.article-read-time');
    if (readTimeEl) {
        readTimeEl.innerHTML = `<i class="far fa-clock"></i> ${minutes} ${psT('readTime')}`;
    } else {
        const metaTop = document.querySelector('.article-meta-top');
        if (metaTop) {
            const badge = document.createElement('span');
            badge.className = 'article-read-time';
            badge.innerHTML = `<i class="far fa-clock"></i> ${minutes} ${psT('readTime')}`;
            metaTop.appendChild(badge);
        } else {
            const articleHero = document.querySelector('.article-hero .container');
            if (articleHero) {
                const badge = document.createElement('span');
                badge.className = 'article-read-time';
                badge.style.cssText = 'display:inline-block;margin-top:12px;font-size:0.9rem;color:var(--text-secondary);';
                badge.innerHTML = `<i class="far fa-clock"></i> ${minutes} ${psT('readTime')}`;
                articleHero.appendChild(badge);
            }
        }
    }
}

function initReadingProgress() {
    const progressBar = document.createElement('div');
    progressBar.className = 'reading-progress';
    progressBar.innerHTML = '<div class="progress-fill"></div>';
    document.body.appendChild(progressBar);
    
    const fill = progressBar.querySelector('.progress-fill');
    
    window.addEventListener('scroll', () => {
        const docHeight = document.documentElement.scrollHeight - window.innerHeight;
        if (docHeight <= 0) return;
        const scrolled = (window.scrollY / docHeight) * 100;
        fill.style.width = scrolled + '%';
    });
}

function initReactions() {
    const articleBody = document.querySelector('.article-body');
    if (!articleBody) return;

    const pageKey = 'reactions_' + window.location.pathname;
    const votedKey = 'voted_' + window.location.pathname;

    const reactions = [
        { emoji: '👍', label: psT('rUseful'), key: 'useful' },
        { emoji: '❤️', label: psT('rLove'), key: 'love' },
        { emoji: '🤔', label: psT('rInteresting'), key: 'interesting' },
        { emoji: '🔥', label: psT('rImportant'), key: 'important' }
    ];

    function getCounts() {
        try {
            return JSON.parse(localStorage.getItem(pageKey)) || {};
        } catch { return {}; }
    }

    function getVoted() {
        return localStorage.getItem(votedKey);
    }

    const bar = document.createElement('div');
    bar.className = 'reactions-bar';
    bar.innerHTML = '<h4>' + psT('rateQ') + '</h4>';

    const counts = getCounts();
    const voted = getVoted();

    reactions.forEach(r => {
        const btn = document.createElement('button');
        btn.className = 'reaction-btn' + (voted === r.key ? ' active' : '');
        btn.innerHTML = `<span class="emoji">${r.emoji}</span> ${r.label} <span class="count">${counts[r.key] || 0}</span>`;

        btn.addEventListener('click', () => {
            if (getVoted()) return;

            const currentCounts = getCounts();
            currentCounts[r.key] = (currentCounts[r.key] || 0) + 1;
            localStorage.setItem(pageKey, JSON.stringify(currentCounts));
            localStorage.setItem(votedKey, r.key);

            btn.classList.add('active', 'pop');
            btn.querySelector('.count').textContent = currentCounts[r.key];

            bar.querySelectorAll('.reaction-btn').forEach(b => {
                b.style.pointerEvents = 'none';
            });

            setTimeout(() => btn.classList.remove('pop'), 300);
        });

        bar.appendChild(btn);
    });

    const shareButtons = articleBody.querySelector('.share-buttons');
    if (shareButtons) {
        shareButtons.parentNode.insertBefore(bar, shareButtons.nextSibling);
    } else {
        const articleContent = articleBody.querySelector('.article-content');
        if (articleContent) {
            articleContent.appendChild(bar);
        }
    }
}

const progressStyles = document.createElement('style');
progressStyles.textContent = `
    .reading-progress {
        position: fixed;
        top: 72px;
        left: 0;
        right: 0;
        height: 3px;
        background: var(--bg-elevated);
        z-index: 999;
    }
    
    .reading-progress .progress-fill {
        height: 100%;
        background: var(--gradient-primary);
        width: 0%;
        transition: width 0.1s ease;
    }
    
    .quick-nav-item.active {
        border-color: var(--primary);
        color: var(--primary);
        background: rgba(0, 255, 136, 0.05);
    }
    
    .article-toc {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: 24px;
        margin-bottom: 32px;
    }
    
    .article-toc h4 {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.95rem;
        font-weight: 700;
        margin-bottom: 16px;
        color: var(--text-primary);
    }
    
    .article-toc h4 i { color: var(--primary); }
    
    .toc-list {
        list-style: none;
        padding: 0;
        margin: 0;
    }
    
    .toc-list li {
        margin-bottom: 4px;
    }
    
    .toc-list a {
        display: block;
        padding: 8px 12px;
        color: var(--text-secondary);
        text-decoration: none;
        font-size: 0.9rem;
        border-radius: 8px;
        border-left: 2px solid transparent;
        transition: all 0.2s ease;
    }
    
    .toc-list a:hover {
        color: var(--primary);
        background: rgba(0, 255, 136, 0.05);
    }
    
    .toc-list a.active {
        color: var(--primary);
        border-left-color: var(--primary);
        background: rgba(0, 255, 136, 0.05);
    }
    
    .toc-list .toc-h3 {
        padding-left: 28px;
        font-size: 0.85rem;
    }
    
    .article-toc-toggle {
        display: none;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 12px 16px;
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: 8px;
        color: var(--text-primary);
        font-size: 0.9rem;
        font-weight: 600;
        cursor: pointer;
        margin-bottom: 12px;
    }
    
    .article-toc.toc-collapsible .toc-list,
    .article-toc.toc-collapsible h4 {
        display: none;
    }
    
    .article-toc.toc-collapsible.toc-open .toc-list {
        display: block;
    }
    
    .article-toc.toc-collapsible.toc-open h4 {
        display: flex;
    }
    
    .article-toc.toc-collapsible.toc-open .article-toc-toggle {
        margin-bottom: 16px;
    }
    
    @media (min-width: 769px) {
        .article-toc {
            position: sticky;
            top: 100px;
        }
    }
    
    .bookmark-btn {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 20px;
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: 12px;
        color: var(--text-secondary);
        font-size: 0.9rem;
        cursor: pointer;
        transition: all 0.2s ease;
    }
    
    .bookmark-btn:hover {
        border-color: var(--primary);
        color: var(--primary);
    }
    
    .bookmark-btn.saved {
        background: rgba(0, 255, 136, 0.1);
        border-color: var(--primary);
        color: var(--primary);
    }
    
    .toast {
        position: fixed;
        bottom: 100px;
        left: 50%;
        transform: translateX(-50%) translateY(20px);
        background: var(--bg-card);
        border: 1px solid var(--primary);
        color: var(--primary);
        padding: 12px 24px;
        border-radius: 12px;
        font-size: 0.9rem;
        font-weight: 500;
        z-index: 10001;
        opacity: 0;
        transition: all 0.3s ease;
        pointer-events: none;
    }
    
    .toast.visible {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
    }

    .reactions-bar {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
        margin: 32px 0;
        padding: 24px;
        background: var(--bg-elevated);
        border: 1px solid var(--border);
        border-radius: 16px;
    }

    .reactions-bar h4 {
        width: 100%;
        font-size: 0.9rem;
        color: var(--text-muted);
        margin-bottom: 8px;
        font-weight: 500;
    }

    .reaction-btn {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 18px;
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        cursor: pointer;
        font-size: 0.9rem;
        color: var(--text-secondary);
        transition: all 0.2s ease;
        font-family: inherit;
    }

    .reaction-btn:hover {
        border-color: var(--primary);
        transform: translateY(-2px);
    }

    .reaction-btn.active {
        border-color: var(--primary);
        background: rgba(0, 255, 136, 0.1);
        color: var(--primary);
    }

    .reaction-btn .emoji { font-size: 1.2rem; }
    .reaction-btn .count { font-weight: 600; font-size: 0.85rem; }

    @keyframes reactionPop {
        0% { transform: scale(1); }
        50% { transform: scale(1.3); }
        100% { transform: scale(1); }
    }

    .reaction-btn.pop .emoji {
        animation: reactionPop 0.3s ease;
    }
`;
document.head.appendChild(progressStyles);
