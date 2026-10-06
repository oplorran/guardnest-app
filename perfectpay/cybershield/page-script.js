document.addEventListener('DOMContentLoaded', () => {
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

function initContactForm() {
    const form = document.getElementById('contactForm');
    if (!form) return;

    form.addEventListener('submit', (e) => {
        e.preventDefault();
        const button = form.querySelector('button[type="submit"]');
        const originalText = button.innerHTML;
        button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
        button.disabled = true;

        setTimeout(() => {
            button.innerHTML = '<i class="fas fa-check"></i> Mensagem enviada!';
            button.style.background = '#10b981';
            form.reset();

            setTimeout(() => {
                button.innerHTML = originalText;
                button.style.background = '';
                button.disabled = false;
            }, 3000);
        }, 1000);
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
        button.innerHTML = '<i class="fas fa-check"></i> Copiado!';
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
        <h4><i class="fas fa-bookmark"></i> Neste Artigo</h4>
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
    tocToggle.setAttribute('aria-label', 'Abrir índice');
    tocToggle.innerHTML = '<i class="fas fa-list"></i> Neste Artigo';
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
    bookmarkBtn.setAttribute('aria-label', 'Salvar artigo');
    bookmarkBtn.innerHTML = isArticleSaved(url)
        ? '<i class="fas fa-bookmark"></i> Salvo'
        : '<i class="far fa-bookmark"></i> Salvar para depois';

    bookmarkBtn.addEventListener('click', () => {
        if (isArticleSaved(url)) {
            removeArticle(url);
            bookmarkBtn.classList.remove('saved');
            bookmarkBtn.innerHTML = '<i class="far fa-bookmark"></i> Salvar para depois';
            showToast('Artigo removido');
        } else {
            saveArticle(url, title);
            bookmarkBtn.classList.add('saved');
            bookmarkBtn.innerHTML = '<i class="fas fa-bookmark"></i> Salvo';
            showToast('Artigo salvo!');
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
        readTimeEl.innerHTML = `<i class="far fa-clock"></i> ${minutes} min de leitura`;
    } else {
        const metaTop = document.querySelector('.article-meta-top');
        if (metaTop) {
            const badge = document.createElement('span');
            badge.className = 'article-read-time';
            badge.innerHTML = `<i class="far fa-clock"></i> ${minutes} min de leitura`;
            metaTop.appendChild(badge);
        } else {
            const articleHero = document.querySelector('.article-hero .container');
            if (articleHero) {
                const badge = document.createElement('span');
                badge.className = 'article-read-time';
                badge.style.cssText = 'display:inline-block;margin-top:12px;font-size:0.9rem;color:var(--text-secondary);';
                badge.innerHTML = `<i class="far fa-clock"></i> ${minutes} min de leitura`;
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
        { emoji: '👍', label: 'Útil', key: 'useful' },
        { emoji: '❤️', label: 'Amei', key: 'love' },
        { emoji: '🤔', label: 'Interessante', key: 'interesting' },
        { emoji: '🔥', label: 'Importante', key: 'important' }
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
    bar.innerHTML = '<h4>O que achou deste artigo?</h4>';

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
