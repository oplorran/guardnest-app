document.addEventListener('DOMContentLoaded', () => {
    initCursorGlow();
    initNavbar();
    initSearch();
    initThemeToggle();
    initMobileMenu();
    initCounterAnimation();
    initScrollAnimations();
    initArticleFilter();
    initBackToTop();
    initNewsletterForm();
    initMethodBars();
    initShareButtons();
    initCookieBanner();
});

function initCursorGlow() {
    const cursorGlow = document.querySelector('.cursor-glow');
    
    if (!cursorGlow || window.innerWidth < 768) {
        if (cursorGlow) cursorGlow.style.display = 'none';
        return;
    }
    
    let mouseX = 0, mouseY = 0;
    let currentX = 0, currentY = 0;
    
    document.addEventListener('mousemove', (e) => {
        mouseX = e.clientX;
        mouseY = e.clientY;
    });
    
    function animate() {
        currentX += (mouseX - currentX) * 0.1;
        currentY += (mouseY - currentY) * 0.1;
        
        cursorGlow.style.left = currentX + 'px';
        cursorGlow.style.top = currentY + 'px';
        
        requestAnimationFrame(animate);
    }
    
    animate();
    
    document.addEventListener('mouseleave', () => {
        cursorGlow.style.opacity = '0';
    });
    
    document.addEventListener('mouseenter', () => {
        cursorGlow.style.opacity = '0.5';
    });
}

function initNavbar() {
    const navbar = document.querySelector('.navbar');
    if (!navbar) return;

    const navLinks = document.querySelectorAll('.nav-links a');
    
    window.addEventListener('scroll', () => {
        if (window.scrollY > 50) {
            navbar.classList.add('scrolled');
        } else {
            navbar.classList.remove('scrolled');
        }
    });
    
    const sections = document.querySelectorAll('section[id]');
    
    window.addEventListener('scroll', () => {
        const scrollY = window.scrollY + 100;
        
        sections.forEach(section => {
            const sectionTop = section.offsetTop;
            const sectionHeight = section.offsetHeight;
            const sectionId = section.getAttribute('id');
            
            if (scrollY >= sectionTop && scrollY < sectionTop + sectionHeight) {
                navLinks.forEach(link => {
                    link.classList.remove('active');
                    if (link.getAttribute('href') === `#${sectionId}`) {
                        link.classList.add('active');
                    }
                });
            }
        });
    });
    
    navLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            const targetId = link.getAttribute('href');
            if (!targetId || !targetId.startsWith('#')) return;

            const targetSection = document.querySelector(targetId);
            if (targetSection) {
                e.preventDefault();
                const offsetTop = targetSection.offsetTop - 80;
                window.scrollTo({
                    top: offsetTop,
                    behavior: 'smooth'
                });
            }
        });
    });
}

function initSearch() {
    const navActions = document.querySelector('.nav-actions');
    const themeToggle = document.getElementById('themeToggle');
    if (!navActions || !themeToggle) return;

    const pathParts = window.location.pathname.split('/').filter(Boolean);
    const inSubDir = pathParts.length > 1;
    const basePath = inSubDir ? '../' : '';
    const resolveUrl = (url) => basePath + url;

    const contentIndex = [
        { title: 'Início', description: 'CyberShield - Segurança Digital e Proteção em Redes Sociais', url: resolveUrl('index.html'), category: 'Página' },
        { title: 'WhatsApp', description: 'Proteção contra clonagem, golpes e espionagem no WhatsApp', url: resolveUrl('whatsapp.html'), category: 'Plataforma' },
        { title: 'Instagram', description: 'Segurança, recuperação de conta e proteção contra phishing', url: resolveUrl('instagram.html'), category: 'Plataforma' },
        { title: 'TikTok', description: 'Privacidade e segurança para criadores no TikTok', url: resolveUrl('tiktok.html'), category: 'Plataforma' },
        { title: 'Facebook', description: 'Proteção de conta e alertas de login no Facebook', url: resolveUrl('facebook.html'), category: 'Plataforma' },
        { title: 'Telegram', description: 'Chats secretos e segurança no Telegram', url: resolveUrl('telegram.html'), category: 'Plataforma' },
        { title: 'Snapchat', description: 'Snap Map, localização e privacidade no Snapchat', url: resolveUrl('snapchat.html'), category: 'Plataforma' },
        { title: 'Todos os Artigos', description: 'Explore todos os artigos sobre segurança digital', url: resolveUrl('artigos.html'), category: 'Recursos' },
        { title: 'Ferramentas', description: 'Gerenciadores de senha, VPNs e autenticadores', url: resolveUrl('ferramentas.html'), category: 'Recursos' },
        { title: 'Teste de Segurança', description: 'Avalie o nível de segurança das suas contas', url: resolveUrl('teste-seguranca.html'), category: 'Recursos' },
        { title: 'Checklist de Segurança', description: 'Lista de verificação para proteger suas contas', url: resolveUrl('checklist.html'), category: 'Recursos' },
        { title: 'Glossário', description: 'Termos e conceitos de segurança digital', url: resolveUrl('glossario.html'), category: 'Recursos' },
        { title: 'Contato', description: 'Entre em contato com o CyberShield', url: resolveUrl('contato.html'), category: 'Recursos' },
        { title: 'Clonagem WhatsApp', description: 'Como hackers clonam WhatsApp e como se proteger', url: resolveUrl('artigos/whatsapp-clonagem.html'), category: 'Artigo' },
        { title: 'Recuperação Instagram', description: 'Guia para recuperar conta hackeada do Instagram', url: resolveUrl('artigos/instagram-recuperacao.html'), category: 'Artigo' },
        { title: 'Golpe do PIX', description: 'Como identificar e evitar golpes de PIX no WhatsApp', url: resolveUrl('artigos/golpe-pix.html'), category: 'Artigo' },
        { title: 'Autenticação 2FA', description: 'Guia completo de autenticação de dois fatores', url: resolveUrl('artigos/2fa-guia.html'), category: 'Artigo' },
        { title: 'Privacidade TikTok', description: 'Proteção de dados e privacidade no TikTok', url: resolveUrl('artigos/tiktok-privacidade.html'), category: 'Artigo' },
        { title: 'Phishing Instagram', description: 'Páginas falsas que roubam contas do Instagram', url: resolveUrl('artigos/instagram-phishing.html'), category: 'Artigo' },
        { title: 'Segurança para Crianças', description: 'Guia para pais sobre proteção digital infantil', url: resolveUrl('artigos/protecao-menores.html'), category: 'Artigo' },
        { title: 'Senhas Invioláveis', description: 'Como criar senhas fortes - guia definitivo', url: resolveUrl('artigos/senhas-seguras.html'), category: 'Artigo' },
        { title: 'Wi-Fi Público', description: 'Perigos e proteção em redes Wi-Fi públicas', url: resolveUrl('artigos/wifi-publico.html'), category: 'Artigo' },
        { title: 'Phishing', description: 'Método de ataque com páginas falsas', url: resolveUrl('metodos/phishing.html'), category: 'Método' },
        { title: 'Engenharia Social', description: 'Manipulação psicológica para obter acesso', url: resolveUrl('metodos/engenharia-social.html'), category: 'Método' },
        { title: 'SIM Swapping', description: 'Clonagem de chip para interceptar códigos', url: resolveUrl('metodos/sim-swapping.html'), category: 'Método' },
        { title: 'Brute Force', description: 'Tentativas automáticas de senha', url: resolveUrl('metodos/brute-force.html'), category: 'Método' },
        { title: 'Man-in-the-Middle', description: 'Interceptação em redes Wi-Fi', url: resolveUrl('metodos/mitm.html'), category: 'Método' },
        { title: 'Malware e Spyware', description: 'Softwares maliciosos e keyloggers', url: resolveUrl('metodos/malware.html'), category: 'Método' },
        { title: 'Gerenciadores de Senha', description: 'Bitwarden, 1Password e LastPass', url: resolveUrl('ferramentas/gerenciadores-senha.html'), category: 'Ferramenta' },
        { title: 'Apps Autenticadores', description: 'Google Auth, Authy e Microsoft Authenticator', url: resolveUrl('ferramentas/autenticadores.html'), category: 'Ferramenta' },
        { title: 'VPNs Confiáveis', description: 'NordVPN, ExpressVPN e ProtonVPN', url: resolveUrl('ferramentas/vpns.html'), category: 'Ferramenta' },
        { title: 'Verificadores de Vazamento', description: 'Have I Been Pwned e Firefox Monitor', url: resolveUrl('ferramentas/vazamentos.html'), category: 'Ferramenta' },
        { title: 'Gerador de Senhas', description: 'Gere senhas seguras aleatórias', url: resolveUrl('ferramentas/gerador-senhas.html'), category: 'Ferramenta' },
        { title: 'Alertas de Segurança', description: 'Últimas ameaças e vulnerabilidades', url: resolveUrl('alertas.html'), category: 'Recursos' },
        { title: 'Sobre o CyberShield', description: 'Nossa missão, equipe e valores', url: resolveUrl('sobre.html'), category: 'Página' },
        { title: 'Estatísticas de Ciberataques', description: 'Dados e números sobre ataques digitais', url: resolveUrl('estatisticas.html'), category: 'Recursos' },
        { title: 'Golpe QR Code PIX', description: 'Golpes com QR Code do PIX', url: resolveUrl('artigos/golpe-qrcode-pix.html'), category: 'Artigo' },
        { title: 'Deepfakes', description: 'Ameaças de deepfake e como se proteger', url: resolveUrl('artigos/deepfakes.html'), category: 'Artigo' },
        { title: 'Segurança em Jogos Online', description: 'Proteja suas contas de games', url: resolveUrl('artigos/jogos-online.html'), category: 'Artigo' },
        { title: 'Golpes com Criptomoedas', description: 'Fraudes cripto e como evitar', url: resolveUrl('artigos/criptomoedas.html'), category: 'Artigo' }
    ];

    const searchBtn = document.createElement('button');
    searchBtn.className = 'search-toggle theme-toggle';
    searchBtn.setAttribute('aria-label', 'Buscar');
    searchBtn.innerHTML = '<i class="fas fa-search"></i>';
    navActions.insertBefore(searchBtn, themeToggle);

    const modal = document.createElement('div');
    modal.className = 'search-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Busca');
    modal.innerHTML = `
        <div class="search-modal-backdrop"></div>
        <div class="search-modal-content">
            <div class="search-input-wrapper">
                <i class="fas fa-search"></i>
                <input type="search" class="search-input" placeholder="Buscar artigos, plataformas, ferramentas..." autocomplete="off">
                <button class="search-close" aria-label="Fechar"><i class="fas fa-times"></i></button>
            </div>
            <div class="search-results"></div>
        </div>
    `;
    document.body.appendChild(modal);

    const input = modal.querySelector('.search-input');
    const resultsContainer = modal.querySelector('.search-results');
    const backdrop = modal.querySelector('.search-modal-backdrop');
    const closeBtn = modal.querySelector('.search-close');

    function openModal() {
        modal.classList.add('active');
        input.value = '';
        resultsContainer.innerHTML = '';
        input.focus();
    }

    function closeModal() {
        modal.classList.remove('active');
    }

    function renderResults(query) {
        const q = query.toLowerCase().trim();
        if (q.length < 2) {
            resultsContainer.innerHTML = '<p class="search-hint">Digite pelo menos 2 caracteres para buscar</p>';
            return;
        }
        const filtered = contentIndex.filter(item =>
            item.title.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            item.category.toLowerCase().includes(q)
        );
        if (filtered.length === 0) {
            resultsContainer.innerHTML = '<p class="search-empty">Nenhum resultado encontrado</p>';
            return;
        }
        resultsContainer.innerHTML = filtered.map(item => `
            <a href="${item.url}" class="search-result-card">
                <span class="search-result-category">${item.category}</span>
                <span class="search-result-title">${item.title}</span>
                <span class="search-result-desc">${item.description}</span>
            </a>
        `).join('');
    }

    searchBtn.addEventListener('click', openModal);
    closeBtn.addEventListener('click', closeModal);
    backdrop.addEventListener('click', closeModal);

    input.addEventListener('input', () => renderResults(input.value));
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeModal();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('active')) closeModal();
    });
}

function initThemeToggle() {
    const themeCycle = ['dark', 'light', 'high-contrast'];
    const savedTheme = localStorage.getItem('theme') || 'light';
    document.documentElement.setAttribute('data-theme', savedTheme);

    const themeToggle = document.getElementById('themeToggle');
    if (!themeToggle) return;
    const icon = themeToggle.querySelector('i');
    if (!icon) return;
    updateThemeIcon(savedTheme);

    themeToggle.addEventListener('click', () => {
        const currentTheme = document.documentElement.getAttribute('data-theme');
        const currentIndex = themeCycle.indexOf(currentTheme);
        const newTheme = themeCycle[(currentIndex + 1) % themeCycle.length];
        document.documentElement.setAttribute('data-theme', newTheme);
        localStorage.setItem('theme', newTheme);
        updateThemeIcon(newTheme);
    });

    function updateThemeIcon(theme) {
        const icons = { dark: 'fas fa-moon', light: 'fas fa-sun', 'high-contrast': 'fas fa-eye' };
        icon.className = icons[theme] || 'fas fa-moon';
    }
}

function initMobileMenu() {
    const mobileMenuBtn = document.getElementById('mobileMenu');
    if (!mobileMenuBtn) return;

    const navLinks = document.querySelector('.nav-links');
    const navActions = document.querySelector('.nav-actions');
    if (!navLinks || !navActions) return;
    
    mobileMenuBtn.addEventListener('click', () => {
        mobileMenuBtn.classList.toggle('active');
        
        let mobileNav = document.querySelector('.mobile-nav');
        
        if (!mobileNav) {
            mobileNav = document.createElement('div');
            mobileNav.className = 'mobile-nav';
            mobileNav.innerHTML = `
                <div class="mobile-nav-content">
                    ${navLinks.outerHTML}
                    ${navActions.outerHTML}
                </div>
            `;
            document.body.appendChild(mobileNav);
        }
        
        mobileNav.classList.toggle('active');
        
        mobileNav.querySelectorAll('a').forEach(link => {
            link.addEventListener('click', () => {
                mobileNav.classList.remove('active');
                mobileMenuBtn.classList.remove('active');
            });
        });
    });
}

function initCounterAnimation() {
    const counters = document.querySelectorAll('[data-count]');
    if (counters.length === 0) return;
    
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                animateCounter(entry.target);
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.5 });
    
    counters.forEach(counter => observer.observe(counter));
    
    function animateCounter(element) {
        const target = parseInt(element.getAttribute('data-count'));
        const duration = 2000;
        const step = target / (duration / 16);
        let current = 0;
        
        const timer = setInterval(() => {
            current += step;
            if (current >= target) {
                element.textContent = formatNumber(target);
                clearInterval(timer);
            } else {
                element.textContent = formatNumber(Math.floor(current));
            }
        }, 16);
    }
    
    function formatNumber(num) {
        if (num >= 1000) {
            return (num / 1000).toFixed(0) + 'K+';
        }
        return num.toString();
    }
}

function initScrollAnimations() {
    const animatedElements = document.querySelectorAll(
        '.platform-card, .article-card, .method-card, .tool-card, .section-header'
    );
    if (animatedElements.length === 0) return;
    
    animatedElements.forEach(el => {
        el.setAttribute('data-animate', '');
    });
    
    const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry, index) => {
            if (entry.isIntersecting) {
                setTimeout(() => {
                    entry.target.classList.add('visible');
                }, index * 100);
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });
    
    animatedElements.forEach(el => observer.observe(el));
}

function initArticleFilter() {
    const filterBtns = document.querySelectorAll('.filter-btn');
    const articles = document.querySelectorAll('.article-card');
    if (filterBtns.length === 0) return;
    
    filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            filterBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            const filter = btn.getAttribute('data-filter');
            
            articles.forEach(article => {
                const category = article.getAttribute('data-category');
                
                if (filter === 'all' || category === filter) {
                    article.style.display = 'block';
                    article.style.animation = 'fadeInUp 0.5s ease forwards';
                } else {
                    article.style.display = 'none';
                }
            });
        });
    });
}

function initBackToTop() {
    const backToTopBtn = document.getElementById('backToTop');
    if (!backToTopBtn) return;
    
    window.addEventListener('scroll', () => {
        if (window.scrollY > 500) {
            backToTopBtn.classList.add('visible');
        } else {
            backToTopBtn.classList.remove('visible');
        }
    });
    
    backToTopBtn.addEventListener('click', () => {
        window.scrollTo({
            top: 0,
            behavior: 'smooth'
        });
    });
}

function initNewsletterForm() {
    const form = document.getElementById('newsletterForm');
    if (!form) return;
    
    form.addEventListener('submit', (e) => {
        e.preventDefault();
        
        const email = form.querySelector('input[type="email"]').value;
        const button = form.querySelector('button');
        const originalText = button.innerHTML;
        
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
        button.disabled = true;
        
        setTimeout(() => {
            button.innerHTML = '<i class="fas fa-check"></i> Inscrito!';
            button.style.background = '#10b981';
            
            setTimeout(() => {
                button.innerHTML = originalText;
                button.style.background = '';
                button.disabled = false;
                form.reset();
            }, 2000);
        }, 1500);
    });
}

function initMethodBars() {
    const methodCards = document.querySelectorAll('.method-card');
    if (methodCards.length === 0) return;
    
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                const bars = entry.target.querySelectorAll('.bar .fill');
                bars.forEach(bar => {
                    const width = bar.style.width;
                    bar.style.width = '0%';
                    setTimeout(() => {
                        bar.style.width = width;
                    }, 200);
                });
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.5 });
    
    methodCards.forEach(card => observer.observe(card));
}

function initCookieBanner() {
    if (localStorage.getItem('cookieConsent')) return;

    var privacyLink = 'privacidade.html';
    var cookieMsg = 'Este site utiliza cookies para melhorar sua experiência. Ao continuar navegando, você concorda com nossa';
    var privacyLabel = 'Política de Privacidade';
    var acceptLabel = 'Aceitar';
    var rejectLabel = 'Recusar';
    var path = window.location.pathname;
    var htmlLang = (document.documentElement.getAttribute('lang') || '').toLowerCase();
    var marked = document.documentElement.getAttribute('data-cs-lang') || '';
    function inFolder(code) {
        // O idioma efetivo (data-cs-lang, definido pelo país do IP / escolha)
        // manda. Sem ele, cai para o caminho da pasta.
        if (marked) return marked === code;
        return new RegExp('/cybershield/' + code + '(/|$)').test(path);
    }
    if (inFolder('en') || (!marked && !inFolder('es') && !inFolder('fr') && !inFolder('it') && !inFolder('de') && htmlLang.startsWith('en') && path.indexOf('/cybershield') === -1 && path.indexOf('/whatsapp/') === -1 && path.indexOf('/instagram/') === -1)) {
        privacyLink = 'privacy.html';
        cookieMsg = 'This site uses cookies to improve your experience. By continuing to browse, you agree to our';
        privacyLabel = 'Privacy Policy';
        acceptLabel = 'Accept';
        rejectLabel = 'Decline';
    } else if (inFolder('fr') || htmlLang.startsWith('fr')) {
        privacyLink = 'privacy.html';
        cookieMsg = 'Ce site utilise des cookies pour améliorer votre expérience. En continuant, vous acceptez notre';
        privacyLabel = 'politique de confidentialité';
        acceptLabel = 'Accepter';
        rejectLabel = 'Refuser';
    } else if (inFolder('it') || htmlLang.startsWith('it')) {
        privacyLink = 'privacy.html';
        cookieMsg = 'Questo sito usa i cookie per migliorare la tua esperienza. Continuando, accetti la nostra';
        privacyLabel = 'informativa sulla privacy';
        acceptLabel = 'Accetta';
        rejectLabel = 'Rifiuta';
    } else if (inFolder('de') || htmlLang.startsWith('de')) {
        privacyLink = 'privacy.html';
        cookieMsg = 'Diese Website verwendet Cookies. Wenn Sie weiter surfen, akzeptieren Sie unsere';
        privacyLabel = 'Datenschutzrichtlinie';
        acceptLabel = 'Akzeptieren';
        rejectLabel = 'Ablehnen';
    } else if (inFolder('es') || htmlLang.startsWith('es')) {
        privacyLink = 'privacidad.html';
        cookieMsg = 'Este sitio utiliza cookies para mejorar su experiencia. Al continuar navegando, usted acepta nuestra';
        privacyLabel = 'Política de Privacidad';
        acceptLabel = 'Aceptar';
        rejectLabel = 'Rechazar';
    }

    const banner = document.createElement('div');
    banner.className = 'cookie-banner';
    banner.innerHTML = `
        <p>${cookieMsg} <a href='${privacyLink}'>${privacyLabel}</a>.</p>
        <div class="cookie-banner-actions">
            <button type="button" class="cookie-btn-accept">${acceptLabel}</button>
            <button type="button" class="cookie-btn-reject">${rejectLabel}</button>
        </div>
    `;
    document.body.appendChild(banner);

    requestAnimationFrame(() => {
        banner.classList.add('visible');
    });

    const acceptBtn = banner.querySelector('.cookie-btn-accept');
    const rejectBtn = banner.querySelector('.cookie-btn-reject');

    function hideBanner() {
        banner.classList.remove('visible');
        setTimeout(() => banner.remove(), 500);
    }

    acceptBtn.addEventListener('click', () => {
        localStorage.setItem('cookieConsent', 'accepted');
        hideBanner();
    });

    rejectBtn.addEventListener('click', () => {
        localStorage.setItem('cookieConsent', 'rejected');
        hideBanner();
    });
}

function initShareButtons() {
    document.querySelectorAll('.share-btn').forEach(btn => {
        btn.addEventListener('click', function(e) {
            e.preventDefault();
            const platform = this.dataset.share;
            const url = encodeURIComponent(window.location.href);
            const title = encodeURIComponent(document.title);

            const shareUrls = {
                twitter: `https://twitter.com/intent/tweet?url=${url}&text=${title}`,
                facebook: `https://www.facebook.com/sharer/sharer.php?u=${url}`,
                linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${url}`,
                whatsapp: `https://api.whatsapp.com/send?text=${title}%20${url}`,
                copy: null
            };

            if (platform === 'copy') {
                navigator.clipboard.writeText(window.location.href).then(() => {
                    const icon = this.querySelector('i');
                    const origClass = icon.className;
                    icon.className = 'fas fa-check';
                    setTimeout(() => { icon.className = origClass; }, 2000);
                });
                return;
            }

            if (platform === 'native' && navigator.share) {
                navigator.share({ title: document.title, url: window.location.href });
                return;
            }

            if (shareUrls[platform]) {
                window.open(shareUrls[platform], '_blank', 'width=600,height=400');
            }
        });
    });
}

document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function(e) {
        const targetId = this.getAttribute('href');
        if (targetId === '#') return;
        
        const targetElement = document.querySelector(targetId);
        if (targetElement) {
            e.preventDefault();
            const offsetTop = targetElement.offsetTop - 80;
            window.scrollTo({
                top: offsetTop,
                behavior: 'smooth'
            });
        }
    });
});

window.addEventListener('scroll', () => {
    const hero = document.querySelector('.hero');
    if (!hero) return;
    
    const scrolled = window.scrollY;
    const heroContent = hero.querySelector('.hero-content');
    if (!heroContent) return;
    
    if (scrolled < window.innerHeight) {
        heroContent.style.transform = `translateY(${scrolled * 0.3}px)`;
        heroContent.style.opacity = 1 - (scrolled / window.innerHeight) * 0.5;
    }
});

const meterCircle = document.querySelector('.meter-circle');
if (meterCircle) {
    const svg = meterCircle.querySelector('svg');
    if (svg) {
        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        defs.innerHTML = `
            <linearGradient id="meterGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" style="stop-color:#ef4444"/>
                <stop offset="50%" style="stop-color:#f97316"/>
                <stop offset="100%" style="stop-color:#00ff88"/>
            </linearGradient>
        `;
        svg.insertBefore(defs, svg.firstChild);
    }
}

console.log('%c🛡️ CyberShield', 'font-size: 24px; font-weight: bold; color: #00ff88;');
console.log('%cProteja-se. Conhecimento é a melhor defesa.', 'font-size: 14px; color: #a1a1aa;');

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
}
