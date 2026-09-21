/**
 * Teste real de navegador do funil Tinder (sem depender do backend em pé).
 * Sobe um servidor estático em cima de backend/public e stuba as APIs.
 *
 * node _scripts/_tinder-e2e.js
 * Screenshots em backend/_scripts/_shots-tinder/
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', 'public');
// Fora do repo de propósito: *.png está no .cursorignore, e screenshot dentro
// do projeto fica invisível pra revisão.
const SHOTS = path.join(require('os').tmpdir(), 'tinder-shots');
const PORT = 4599;
const BASE = `http://127.0.0.1:${PORT}/tinder-spy/en`;

const MIME = {
    '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json',
};

function servidor() {
    return new Promise((resolve) => {
        const s = http.createServer((req, res) => {
            const rel = decodeURIComponent(req.url.split('?')[0]);
            const full = path.join(ROOT, rel);
            if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
                res.writeHead(404); return res.end('nao encontrado');
            }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
            fs.createReadStream(full).pipe(res);
        });
        s.listen(PORT, '127.0.0.1', () => resolve(s));
    });
}

// Foto que sempre carrega (1x1 vermelho) — evita depender do CDN do Instagram.
const PX = 'data:image/svg+xml;base64,' + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#c2415a"/><text x="200" y="220" font-size="120" text-anchor="middle" fill="#fff">JD</text></svg>'
).toString('base64');

function svgFace(hex, letters) {
    return 'data:image/svg+xml;base64,' + Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#${hex}"/><text x="200" y="230" font-size="72" text-anchor="middle" fill="#fff">${letters}</text></svg>`
    ).toString('base64');
}
const FOLLOWING_F = [
    ['Amanda Costa', 'c2415a'], ['Maria Silva', 'b4532a'], ['Julia Rocha', '7c3aed'],
    ['Camila Dias', '0f766e'], ['Bruna Alves', 'be185d'], ['Fernanda Lima', '1d4ed8'],
    ['Larissa Melo', 'a16207'], ['Beatriz Nunes', '9f1239'], ['Carolina Pinto', '365314'],
    ['Patricia Gomes', '6d28d9'], ['Vanessa Souza', '9a3412'], ['Tatiana Reis', '155e75'],
    ['Sabrina Lopes', '9d174d'], ['Priscila Freitas', '1e3a8a'], ['Renata Castro', '854d0e'],
    ['Daniela Duarte', '7e22ce'], ['Isabela Martins', '0f766e'], ['Helena Barbosa', 'b91c1c'],
];
const FOLLOWING_JSON = {
    data: {
        items: FOLLOWING_F.map(([full_name, hex], i) => ({
            full_name, username: 'u' + i, profile_pic_url: svgFace(hex, full_name.slice(0, 1)), is_verified: false,
        })),
    },
};

// No Playwright a rota registrada por ÚLTIMO tem precedência, então os
// catch-alls entram primeiro e as rotas específicas depois.
async function stub(page) {
    await page.route('**/api/**', (r) => r.fulfill({ json: {} }));
    await page.route('**/api/tinder/**', (r) => r.fulfill({ json: { success: true } }));
    await page.route('**/api/insta/userinfo-username*', (r) => r.fulfill({
        json: {
            user: {
                pk: '999', username: 'jdoe', full_name: '', page_name: 'Marcus Vale',
                profile_pic_url: PX, is_private: false, is_verified: true,
                biography: 'coffee, gym, bad decisions', follower_count: 4200,
            },
        },
    }));
    await page.route('**/api/insta/userposts*', (r) => r.fulfill({
        json: {
            data: {
                items: Array.from({ length: 8 }, (_, i) => ({
                    media_type: 1, image_versions2: { candidates: [{ url: svgFace('4' + (i + 2) + '415a', 'P' + i) }] },
                })),
            },
        },
    }));
    await page.route('**/api/insta/userfollowing*', (r) => r.fulfill({ json: FOLLOWING_JSON }));
    await page.route('**/api/insta/following*', (r) => r.fulfill({ json: FOLLOWING_JSON }));
    await page.route('**/api/whatsapp-check/**', (r) => r.fulfill({
        json: { name: '1win', picture: PX, about: 'busy', registered: true },
    }));
    await page.route('**/api/tinder/config*', (r) => r.fulfill({
        json: {
            checkout_configured: true,
            checkout_url_en_basic: 'https://example.com/basic',
            checkout_url_en_complete: 'https://example.com/complete',
            upsells: [],
        },
    }));
    await stubGeo(page);
}

async function stubNoPhoto(page) {
    await page.route('**/api/**', (r) => r.fulfill({ json: {} }));
    await page.route('**/api/tinder/**', (r) => r.fulfill({ json: { success: true } }));
    await page.route('**/api/insta/userinfo-username*', (r) => r.fulfill({
        json: {
            user: {
                pk: '999', username: 'jdoe', full_name: '', page_name: 'Marcus Vale',
                profile_pic_url: '', has_anonymous_profile_picture: true,
                is_private: true, is_verified: false,
                biography: '', follower_count: 12, media_count: 0,
            },
        },
    }));
    await page.route('**/api/insta/userposts*', (r) => r.fulfill({ json: { data: { items: [] } } }));
    await page.route('**/api/insta/following*', (r) => r.fulfill({ json: { data: { items: [] } } }));
    await page.route('**/api/whatsapp-check/**', (r) => r.fulfill({
        json: { name: '1win', picture: '', about: '', registered: true },
    }));
    await page.route('**/api/tinder/config*', (r) => r.fulfill({
        json: {
            checkout_configured: true,
            checkout_url_en_basic: 'https://example.com/basic',
            checkout_url_en_complete: 'https://example.com/complete',
            upsells: [],
        },
    }));
    await stubGeo(page);
}

async function stubGeo(page) {
    await page.route('**/api/tinder/geo-locations*', (r) => r.fulfill({
        json: {
            success: true,
            geo: { city: 'Curitiba', state: 'Paraná', country_code: 'BR' },
            locations: [],
        },
    }));
    await page.route('**/api/geo*', (r) => r.fulfill({
        json: { success: true, city: 'Curitiba', state: 'Paraná', country_code: 'BR' },
    }));
}

const erros = [];

async function shot(page, nome) {
    await page.screenshot({ path: path.join(SHOTS, nome + '.png'), fullPage: false });
}

(async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const srv = await servidor();
    const browser = await chromium.launch();
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') erros.push('console: ' + m.text()); });
    await stub(page);

    const ok = [];
    const falhou = [];
    const checa = (cond, msg) => (cond ? ok : falhou).push(msg);

    // ─────────── 1. PÁGINA 1 (index.html): só o GÊNERO ───────────
    // Página própria (URL/evento de funil próprios, como Zap/Insta). O gênero
    // decide de que lado a API do Instagram puxa as fotos (homem → seguidas
    // mulheres; mulher → seguidos homens) e leva pra página de busca.
    await page.goto(BASE + '/index.html?ig=jdoe&phone=15551234567');
    await page.waitForSelector('#gpick .opt[data-v="male"]', { timeout: 8000 });
    checa(/index\.html/.test(page.url()), 'deep link ig+phone não pula o gênero');
    checa(await page.evaluate(() => !localStorage.getItem('tinder_ig')),
        'index não grava o @ no estado — o passo do Instagram é obrigatório');
    checa(await page.isVisible('#gpick .opt[data-v="male"]'), 'index.html mostra só a escolha de gênero');
    checa(!(await page.$('#ig')), 'index.html NÃO tem campo de @ (isso é outra página)');
    checa(!(await page.$('#phone')), 'index.html NÃO tem campo de WhatsApp (isso é outra página)');
    checa(!(await page.isVisible('#quiz')), 'quiz de 3 passos removido');
    await shot(page, '01-pagina1-genero');

    // Escolher o gênero grava o estado e NAVEGA pra who.html (nome + idade)
    await page.click('#gpick .opt[data-v="male"]');
    await page.waitForURL('**/who.html*', { timeout: 8000 });
    checa(page.url().includes('who.html'), 'escolher o gênero leva pra who.html (nome + idade)');
    checa(await page.evaluate(() => JSON.stringify(localStorage).includes('target_gender')),
        'gênero gravado no estado antes de qualquer chamada de API');

    // ─────────── 2. PÁGINA 2 (who.html): nome completo + idade ───────────
    await page.waitForSelector('#fullName', { timeout: 8000 });
    checa(await page.isVisible('#fullName') && await page.isVisible('#age'),
        'who.html pede nome completo e idade');
    checa(!(await page.$('#ig')) && !(await page.$('#phone')),
        'who.html ainda não pede Instagram nem WhatsApp');
    const whoTxt = (await page.textContent('#who')).replace(/\s+/g, ' ');
    checa(whoTxt.includes('full name') && whoTxt.includes('age'),
        'rótulos da página 2 nomeiam full name e age');
    checa(/Tinder card|first name plus an age/i.test(whoTxt),
        'copy justifica nome e idade pelo card do Tinder');
    checa(whoTxt.includes('he is never notified'),
        'concordância na who.html fecha no singular');
    checa(!/\btheir\b|\bthem\b/.test(whoTxt), 'nenhum pronome genérico sobrou em who.html');

    // Gate: who.html sem gênero volta pro index
    await page.evaluate(() => localStorage.removeItem('tinder_target_gender'));
    await page.goto(BASE + '/who.html');
    await page.waitForURL('**/index.html*', { timeout: 8000 });
    checa(page.url().includes('index.html'), 'who.html sem gênero redireciona pro index (gate)');
    await page.click('#gpick .opt[data-v="male"]');
    await page.waitForURL('**/who.html*', { timeout: 8000 });
    await page.waitForSelector('#fullName', { timeout: 8000 });

    await page.click('button:has-text("Change")');
    await page.waitForURL(/index\.html|\/tinder-spy\/en\/?(\?|$)/, { timeout: 8000 }).catch(() => {});
    checa(await page.isVisible('#gpick .opt[data-v="male"]'), 'botão "Change" na who.html volta pro index');
    await page.click('#gpick .opt[data-v="male"]');
    await page.waitForURL('**/who.html*', { timeout: 8000 });
    await page.waitForSelector('#fullName', { timeout: 8000 });

    await page.fill('#fullName', 'Jordan');
    await page.fill('#age', '12');
    await page.click('#nextBtn');
    await page.waitForTimeout(300);
    checa(await page.isVisible('#nerr'), 'só o primeiro nome: erro inline');
    checa(await page.isVisible('#aerr'), 'idade abaixo de 18: erro inline');

    await page.fill('#fullName', 'Jordan Doe');
    await page.fill('#age', '28');
    await shot(page, '01a-pagina2-nome');
    await page.click('#nextBtn');
    await page.waitForURL('**/search.html*', { timeout: 8000 });
    checa(page.url().includes('search.html'), 'continuar em who.html leva pra search.html');
    checa(await page.evaluate(() => JSON.parse(localStorage.getItem('tinder_target_name') || '""') === 'Jordan Doe'),
        'nome completo gravado no estado');
    checa(await page.evaluate(() => JSON.parse(localStorage.getItem('tinder_target_age') || '0') === 28),
        'idade gravada no estado');

    // ─────────── 3. PÁGINA 3 (search.html): só o @ do Instagram ───────────
    await page.waitForSelector('#ig', { timeout: 8000 });
    checa(await page.isVisible('#ig') && !(await page.$('#phone')),
        'search.html pede só o @ do Instagram (WhatsApp é a próxima página)');
    const heroTxt = (await page.textContent('#search')).replace(/\s+/g, ' ');
    checa(heroTxt.includes("Let's find Jordan's Tinder"),
        'a copy de search.html usa o primeiro nome declarado');
    checa(heroTxt.includes('Instagram username') && !heroTxt.includes('WhatsApp number'),
        'rótulo da página 3 nomeia Instagram, não WhatsApp');
    checa(/connect Instagram|attach Instagram/i.test(heroTxt),
        'copy justifica o @: pessoas no Tinder conectam o Instagram');
    checa(!heroTxt.includes('We use both'),
        'copy da busca não explica o cruzamento de APIs');
    checa(heroTxt.includes('he is never notified'),
        'concordância fecha no singular ("he is", não "he are")');
    checa(!/\btheir\b|\bthem\b/.test(heroTxt), 'nenhum pronome genérico sobrou na busca');

    // Gate: search.html sem gênero salvo volta pro index
    await page.evaluate(() => localStorage.removeItem('tinder_target_gender'));
    await page.goto(BASE + '/search.html');
    await page.waitForTimeout(800);
    checa(page.url().includes('index.html'), 'search.html sem gênero redireciona pro index (gate)');
    await page.click('#gpick .opt[data-v="male"]');
    await page.waitForURL('**/who.html*', { timeout: 8000 });
    await page.click('#nextBtn');
    await page.waitForURL('**/search.html*', { timeout: 8000 });
    await page.waitForSelector('#ig', { timeout: 8000 });

    // Voltar pro passo do nome
    await page.click('button:has-text("Name")');
    await page.waitForURL('**/who.html*', { timeout: 8000 });
    checa(await page.isVisible('#fullName'), 'botão "Name" volta pra who.html');
    await page.click('#nextBtn');
    await page.waitForURL('**/search.html*', { timeout: 8000 });
    await page.waitForSelector('#ig', { timeout: 8000 });

    await page.fill('#ig', 'x');
    await page.click('#nextBtn');
    await page.waitForTimeout(300);
    checa(await page.isVisible('#uerr'), '@ inválido: erro inline na página do Instagram');

    await page.fill('#ig', 'jdoe');
    await page.click('#nextBtn');
    await page.waitForURL('**/phone.html*', { timeout: 8000 });
    checa(page.url().includes('phone.html'), 'continuar no @ leva pra phone.html');
    checa(await page.evaluate(() => JSON.parse(localStorage.getItem('tinder_ig') || '""') === 'jdoe'),
        '@ gravado no estado antes do WhatsApp');

    // ─────────── 4. PÁGINA 4 (phone.html): só o WhatsApp ───────────
    await page.waitForSelector('#phone', { timeout: 8000 });
    checa(await page.isVisible('#phone') && !(await page.$('#ig')),
        'phone.html pede só o WhatsApp (sem campo de @)');
    const phoneTxt = (await page.textContent('#search')).replace(/\s+/g, ' ');
    checa(phoneTxt.includes('WhatsApp number'),
        'rótulo da página 3 nomeia WhatsApp');
    checa(/created with a phone|Signing up for Tinder/i.test(phoneTxt),
        'copy justifica o WhatsApp: Tinder é criado com o número');
    checa(phoneTxt.includes('he is never notified'),
        'concordância no WhatsApp fecha no singular');
    checa(!/\btheir\b|\bthem\b/.test(phoneTxt), 'nenhum pronome genérico sobrou no WhatsApp');

    // Gate: phone.html sem @ salvo volta pra search
    await page.evaluate(() => localStorage.removeItem('tinder_ig'));
    await page.goto(BASE + '/phone.html');
    await page.waitForURL('**/search.html*', { timeout: 8000 });
    checa(page.url().includes('search.html'), 'phone.html sem @ redireciona pra search (gate)');
    await page.waitForSelector('#ig', { timeout: 8000 });
    await page.fill('#ig', 'jdoe');
    await page.click('#nextBtn');
    await page.waitForURL('**/phone.html*', { timeout: 8000 });
    await page.waitForSelector('#phone', { timeout: 8000 });

    // Gate: phone.html sem nome/idade volta pra who
    await page.evaluate(() => localStorage.removeItem('tinder_target_name'));
    await page.goto(BASE + '/phone.html');
    await page.waitForURL('**/who.html*', { timeout: 8000 });
    checa(page.url().includes('who.html'), 'phone.html sem nome redireciona pra who (gate)');
    await page.evaluate(() => {
        localStorage.setItem('tinder_target_name', JSON.stringify('Jordan Doe'));
        localStorage.setItem('tinder_target_age', JSON.stringify(28));
    });
    await page.goto(BASE + '/phone.html');
    await page.waitForSelector('#phone', { timeout: 8000 });

    // Gate: analyzing sem WhatsApp volta pra phone (query string não conta)
    await page.evaluate(() => localStorage.removeItem('tinder_phone'));
    await page.goto(BASE + '/analyzing.html?ig=jdoe&phone=15551234567');
    await page.waitForURL('**/phone.html*', { timeout: 8000 });
    checa(page.url().includes('phone.html'), 'analyzing sem WhatsApp redireciona pra phone (gate)');
    await page.goto(BASE + '/profile.html?ig=jdoe&phone=15551234567');
    await page.waitForURL('**/phone.html*', { timeout: 8000 });
    checa(page.url().includes('phone.html'), 'profile sem WhatsApp no estado volta pra phone');
    await page.waitForSelector('#phone', { timeout: 8000 });

    await page.click('button:has-text("Instagram")');
    await page.waitForURL('**/search.html*', { timeout: 8000 });
    checa(await page.isVisible('#ig'), 'voltar em phone.html retorna pro @');
    await page.click('#nextBtn');
    await page.waitForURL('**/phone.html*', { timeout: 8000 });
    await page.waitForSelector('#phone', { timeout: 8000 });

    await page.fill('#phone', '123');
    await page.click('#findBtn');
    await page.waitForTimeout(400);
    checa(await page.isVisible('#perr'), 'telefone curto: erro inline (número é obrigatório, como no Zap)');
    checa(await page.isVisible('#countryCode'), 'DDI selecionável (bandeira + código do país)');
    checa((await page.$$eval('#countryCode option', function (os) { return os.length; })) > 100,
        'lista de DDI cobre os países');
    await page.selectOption('#countryCode', '+1');
    await page.fill('#phone', '5551234567');
    await shot(page, '01b-pagina3-whatsapp');

    // ─────────── 2b. Busca → confirmação com cruzamento IG ⇄ WhatsApp ───────────
    await page.click('#findBtn');
    await page.waitForSelector('#loadOv.on', { timeout: 5000 });
    checa(await page.isVisible('#loadOv'), 'loading ocupa a tela depois do clique');
    await page.waitForSelector('#confirm', { state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1200);
    checa(await page.isVisible('#confirm'), 'confirmação abre');
    checa((await page.textContent('#cName')).includes('Jordan'), 'confirmação usa o nome digitado, não o da API');
    checa(!(await page.textContent('#cName')).includes('Marcus'), 'confirmação ignora o nome que a API devolveu');
    checa((await page.textContent('#cName')).includes('28'), 'confirmação mostra a idade declarada');
    checa(!(await page.isVisible('#waBoost')), 'card de WhatsApp opcional não existe mais (número já veio)');
    checa((await page.textContent('#foundChip')).includes('TINDER ACCOUNT FOUND'),
        'chip da confirmação fala de Tinder, não de Instagram/WhatsApp');
    checa(!(await page.$('#srcIg')) && !(await page.$('#srcWa')),
        'confirmação não mostra Instagram/WhatsApp (só foto + nome)');
    checa(await page.evaluate(() => JSON.parse(localStorage.getItem('tinder_phone') || '""') === '15551234567'),
        'telefone gravado no estado');
    await shot(page, '02-confirmacao');

    const generoDossie = await page.evaluate(() => ({
        usado: (window.TinderCore.api.resolved() || {}).gender,
        suspeito: window.TinderCore.suspectGender(),
        nomes: window.TinderCore.matches(6).map((m) => m.name),
    }));
    checa(generoDossie.usado === 'female' && generoDossie.suspeito === 'female',
        `alvo homem → perfis femininos (dossiê usou "${generoDossie.usado}")`);

    await page.click('button:has-text("Yes — open")');
    await page.waitForURL('**/analyzing.html*', { timeout: 8000 });
    checa(page.url().includes('analyzing.html'), 'confirmar o alvo leva ao analyzing');

    // ─────────── 3. Analyzing → PROFILE (prova), depois CTA ───────────
    const destinoAnalyzing = await page.evaluate(() => {
        const m = document.documentElement.innerHTML.match(/location\.href = C\.carry\('([a-z-]+\.html)/);
        return m ? m[1] : null;
    });
    checa(destinoAnalyzing === 'profile.html', `analyzing abre o perfil do Tinder (achou: ${destinoAnalyzing})`);
    checa(await page.locator('#openTinder').count() === 1, 'analyzing tem botão "Open their Tinder" depois da invasão');
    checa(await page.locator('#tdLogin').count() === 1, 'analyzing abre com clone do login do Tinder (penetração)');
    checa(await page.locator('#tdLogin .tdl-logo img[src*="tinder-logo.svg"]').count() === 1,
        'login usa a wordmark oficial do Tinder (não emoji)');
    checa(await page.locator('.tp-bar img[src*="tinder-logo.svg"]').count() === 1,
        'popup we\'re in usa a logo oficial do Tinder');
    checa(!(await page.content()).includes('Linked Instagram'),
        'ritual de login não nomeia Instagram');
    checa((await page.locator('#tdlBtnTxt').textContent()).includes('Log in') || (await page.locator('#tdlStTitle').count()) === 1,
        'login do Tinder tem status de invasão');

    // ─────────── 4. PROFILE: prova de que o alvo tem Tinder ───────────
    await page.goto(BASE + '/profile.html?ig=jdoe');
    await page.waitForSelector('#profPhotos .pp', { timeout: 15000 });
    await page.waitForTimeout(1200);
    checa(page.url().includes('profile.html'), 'profile abre SEM exigir e-mail (a prova vem antes do pedido)');
    checa((await page.textContent('.foundtag')).includes('TINDER ACCOUNT FOUND'), 'selo "TINDER ACCOUNT FOUND" sobre a foto');
    checa((await page.textContent('#profName')).includes('Jordan'), 'perfil usa o nome digitado, não o da API');
    checa(!(await page.textContent('#profName')).includes('Marcus'), 'perfil ignora o nome que a API devolveu');
    checa((await page.textContent('#profAge')).includes('28'), 'perfil mostra a idade declarada no card');
    checa(/his Tinder is active|Jordan's Tinder is active/i.test(await page.textContent('.foundbar')),
        'copy do perfil no gênero do alvo');
    const ctaN = (await page.textContent('#ctaN')).trim();
    checa(/^\d+$/.test(ctaN) && Number(ctaN) > 0, `CTA único "See his N matches" com número (${ctaN})`);
    checa(await page.isVisible('.spybar'), 'faixa LIVE presente');
    checa(await page.evaluate(() => !!localStorage.getItem('tinder_app_deadline')),
        'prazo invisível do grátis armado (tinder_app_deadline)');
    checa(!(await page.isVisible('#tinderToasts')), 'sem toasts de prova social dentro do app');
    checa(!(await page.isVisible('#scMatches')) && !(await page.isVisible('#deckWrap')),
        'profile é uma página só de perfil (sem deck nem lista de matches embutidos)');
    await page.waitForFunction(() => (document.getElementById('profRow') || {}).textContent.includes('Curitiba'), { timeout: 8000 }).catch(() => {});
    checa((await page.textContent('#profRow')).includes('Curitiba'),
        'hero usa a cidade do IP (Curitiba), não Nearby/Los Angeles');
    checa((await page.textContent('#profRow')).includes('PR'),
        'cidade do IP sai com UF (Curitiba, PR), não só o nome');
    checa((await page.textContent('#profWhen')).toLowerCase().includes('active'),
        'ativo fica sob o nome, não como pill no canto da foto');
    checa(await page.evaluate(() => {
        const el = document.querySelector('.pinfo');
        const ubar = document.getElementById('ubar');
        if (!el || !ubar) return false;
        return el.getBoundingClientRect().bottom <= ubar.getBoundingClientRect().top + 8;
    }), 'stats de matches aparecem acima do CTA');
    checa(await page.locator('#profOnline').count() === 0, 'sem pill Active colidindo com ACCOUNT FOUND');
    const perfilTxt = await page.textContent('body');
    checa(!/Los Angeles|Austin, TX|Photographer|Tech Institute|Madonna|Hozier|Beyoncé|Adventurous|Café hopping/i.test(perfilTxt),
        'perfil não inventa emprego, Spotify, Passport US nem bio fake');
    checa(await page.evaluate(() => !document.querySelector('#profPhotos .pp.real')),
        'feed do Instagram não entra nítido no álbum do Tinder');
    checa(await page.locator('#profLocked').count() === 1, 'detalhes (Spotify/Passport) ficam travados e borrados');
    checa((await page.textContent('#profPhotoHead')).includes('RECOVERED'),
        'grade pública é RECOVERED PHOTOS, borrada');
    checa(Number(ctaN) >= 22, `dossiê com 22+ matches (${ctaN})`);
    checa(await page.isVisible('#profLikesStrip'), 'perfil empurra o lead pra aba Likes');
    checa(await page.evaluate(() => {
        const tiles = [...document.querySelectorAll('#profPhotos .pp')];
        const imgs = [...document.querySelectorAll('#profPhotos img')];
        return tiles.length >= 6
            && imgs.length > 0
            && imgs.every((i) => (getComputedStyle(i).filter || '').includes('blur'));
    }), 'álbum do alvo tem 6+ tiles e as fotos reais ficam borradas');
    checa(await page.locator('#profActions .pa').count() === 4, 'menu Share/Unmatch/Block/Report em um bloco');
    await shot(page, '04-profile');

    // CTA do perfil → lead-capture (e-mail vem ANTES da lista, como no Zap)
    await page.click('#unlockBtn', { force: true });
    await page.waitForURL('**/lead-capture.html*', { timeout: 8000 });
    checa(page.url().includes('lead-capture.html') && page.url().includes('next=matches'),
        'do perfil, "See matches" cai no e-mail com next=matches');

    // Gate direto: matches e chat sem e-mail voltam pro lead-capture
    await page.goto(BASE + '/matches.html?ig=jdoe');
    await page.waitForTimeout(1200);
    checa(page.url().includes('lead-capture.html'), 'matches.html sem e-mail redireciona pro lead-capture (gate)');
    await page.goto(BASE + '/chat.html?ig=jdoe&m=0');
    await page.waitForTimeout(1200);
    checa(page.url().includes('lead-capture.html'), 'chat.html sem e-mail redireciona pro lead-capture (gate)');

    // Trava do voltar no profile: empurra pra frente (lead-capture), não pra fora
    await page.goto(BASE + '/profile.html?ig=jdoe');
    await page.waitForSelector('#profPhotos .pp', { timeout: 15000 });
    await page.waitForTimeout(800);
    await page.goBack();
    await page.waitForTimeout(1200);
    checa(page.url().includes('lead-capture.html'), 'voltar no profile empurra pro e-mail (trava ativa)');

    // ─────────── 5. LEAD-CAPTURE → MATCHES ───────────
    await page.goto(BASE + '/lead-capture.html?ig=jdoe&next=matches');
    await page.waitForSelector('#email', { timeout: 8000 });
    const lcTxt = (await page.textContent('body')).replace(/\s+/g, ' ');
    checa(lcTxt.includes('His matches') || lcTxt.includes('matches & chats are ready') || lcTxt.includes('Tinder inbox'),
        'lead-capture fala de matches/conversas, não de "relatório pronto"');
    checa((await page.textContent('#goLabel')).includes('matches'), 'botão promete ver os matches');
    await page.fill('#email', 'qa@example.com');
    await page.click('#go', { force: true });
    await page.waitForURL('**/matches.html*', { timeout: 8000 });
    checa(page.url().includes('matches.html'), 'e-mail entregue → lista de matches');
    checa(await page.evaluate(() => localStorage.getItem('tinder_lead_captured') === '1'), 'lead_captured gravado');
    await shot(page, '05-lead-capture-ok');

    // ─────────── 6. MATCHES: lista de conversas ───────────
    await page.waitForSelector('#msgList .mrow', { timeout: 15000 });
    await page.waitForTimeout(900);
    const nRows = await page.evaluate(() => document.querySelectorAll('#msgList .mrow').length);
    checa(nRows >= 22, `pelo menos 22 conversas na lista (${nRows})`);
    checa(String(nRows) === ctaN, `lista tem os mesmos ${ctaN} matches do perfil`);
    checa(await page.isVisible('#newMatches .newface'), 'faixa "New Matches" com tiles');
    checa((await page.textContent('#rbMatches')).trim() === ctaN, 'contador de matches bate com o CTA do perfil');
    checa(await page.isVisible('.delstrip'), 'faixa de chats apagados (não painel de 3 boxes)');
    checa(await page.locator('.chatTop, .recbar').count() === 0, 'sem Chat duplicado nem dashboard MATCHES/DELETED/LATE-NIGHT');
    checa(!(await page.textContent('#scMatches')).includes('LATE-NIGHT'), 'sem métrica late-night na lista');
    checa(await page.evaluate(() => document.querySelectorAll('#newMatches .newface .on').length <= 2),
        'no máximo 2 dots online nos New Matches');
    checa(await page.evaluate(() => document.querySelectorAll('#msgList .mrow .unread').length <= 2),
        'unread só nas primeiras conversas, não em todas');
    checa(await page.isVisible('#unlockBtn'), 'barra de unlock na lista');
    checa(!(await page.isVisible('#deckWrap')), 'lista de matches não embute o deck');
    const previewLista = (await page.textContent('#msgList .mrow .pv')).trim();
    const listPeeks = await page.$$eval('#msgList .mrow:first-child .pv .pk', (els) =>
        els.map((e) => e.textContent.trim().toLowerCase().replace(/[^a-z0-9]/g, '')));
    const matchNames = await page.$$eval('#msgList .mrow .nm', (els) =>
        els.map((e) => e.textContent.replace(/\s+/g, ' ').trim().split(/[\s.]+/)[0].toLowerCase()));
    checa(new Set(matchNames).size === matchNames.length,
        'nenhum primeiro nome repetido nas conversas');
    checa(listPeeks.length > 0, 'prévia da lista deixa 1–2 palavras visíveis no blur');
    const tms = await page.$$eval('#msgList .mrow .tm', (els) => els.map((e) => e.textContent.trim()));
    const nowClock = await page.evaluate(() => {
        const d = new Date();
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    });
    checa(!tms.includes(nowClock), `nenhuma conversa no mesmo minuto do relógio do lead (${nowClock})`);
    checa(tms.filter((t) => /^\d{2}:\d{2}$/.test(t)).length >= 6, 'há horários de hoje na lista, não só madrugada inventada');
    await shot(page, '06-matches');

    // Trava do voltar em matches → profile (loop, como feed↔direct no Insta)
    await page.goBack();
    await page.waitForTimeout(1200);
    checa(page.url().includes('profile.html'), 'voltar em matches joga no profile (não sai do funil)');

    // ─────────── 7. CHAT: conversa individual (tudo borrado, 1–2 palavras) ───────────
    await page.goto(BASE + '/matches.html?ig=jdoe');
    await page.waitForSelector('#msgList .mrow', { timeout: 15000 });
    await page.click('#msgList .mrow');
    await page.waitForURL('**/chat.html*', { timeout: 8000 });
    await page.waitForSelector('#chatBody .bub', { timeout: 8000 });
    await page.waitForTimeout(900);
    checa(page.url().includes('m=0'), 'primeira conversa abre chat.html?m=0');

    const chat = await page.evaluate(() => {
        const stamps = [...document.querySelectorAll('#chatBody .tstamp')]
            .map((e) => e.textContent.trim().slice(0, 5));
        const bolhas = [...document.querySelectorAll('#chatBody .bub')];
        const body = document.getElementById('chatBody');
        return {
            stamps,
            falas: bolhas.map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
            reveladas: bolhas.filter((b) => b.classList.contains('free')).map((b) => b.textContent.trim()),
            trancadas: bolhas.filter((b) => b.classList.contains('locked')).length,
            nPk: document.querySelectorAll('#chatBody .pk').length,
            peeksUltima: (function () {
                const peek = bolhas.filter((b) => b.classList.contains('peek'));
                const last = peek[peek.length - 1];
                return last ? [...last.querySelectorAll('.pk')].map((e) => e.textContent.trim().toLowerCase().replace(/[^a-z0-9]/g, '')) : [];
            })(),
            ultimaEhRevelada: bolhas.length ? bolhas[bolhas.length - 1].classList.contains('free') : false,
            apagadas: document.querySelectorAll('#chatBody .delmark').length,
            divisorias: [...document.querySelectorAll('#chatBody .daydiv')].map((e) => e.textContent.trim()),
            noFim: body.scrollHeight - body.clientHeight - body.scrollTop < 40,
            lockbar: (document.getElementById('clMsg') || {}).textContent || '',
            temTabbar: !!document.querySelector('.tabbar'),
        };
    });
    const minutos = chat.stamps.map((s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; });
    let quedas = 0;
    for (let i = 1; i < minutos.length; i++) if (minutos[i] < minutos[i - 1]) quedas++;
    checa(quedas <= 1, `horários andam pra frente (quedas: ${quedas}) — ${chat.stamps.join(' ')}`);
    checa(chat.reveladas.length === 0, 'nenhuma bolha inteira fica legível');
    checa(chat.nPk > 0, `palavras-isca saltam do blur (${chat.nPk})`);
    checa(chat.trancadas > 6, `o resto da conversa fica trancado (${chat.trancadas} bolhas)`);
    checa(chat.peeksUltima.some((w) => listPeeks.includes(w)),
        `lista e kicker compartilham a palavra visível (${chat.peeksUltima.join(',')} vs ${listPeeks.join(',')})`);
    checa(previewLista.toLowerCase().includes(chat.peeksUltima[0] || '___'),
        `prévia da lista contém o kicker ("${previewLista}")`);
    checa(chat.noFim, 'o chat abre na última mensagem, como app de verdade');
    checa(!/\b(he|his|him|she|her)\b/i.test(chat.falas.join(' ')),
        'a troca de pronomes NÃO vaza pro diálogo gerado (data-pn-skip funcionando)');
    checa(chat.divisorias.includes('YESTERDAY') && chat.divisorias.includes('TODAY'),
        'conversa atravessa a meia-noite com divisória de dia');
    checa(/full report/i.test(chat.lockbar), 'barra de bloqueio aponta pro relatório');
    checa(!chat.temTabbar, 'chat sem tabbar (tela cheia, como o chat real)');
    await shot(page, '07-chat');

    // Voltar no chat → lista
    await page.click('#chatBack');
    await page.waitForURL('**/matches.html*', { timeout: 8000 });
    checa(page.url().includes('matches.html'), 'seta de voltar do chat volta pra lista');

    // Segunda conversa: também toda borrada, sem bolha grátis
    await page.goto(BASE + '/chat.html?ig=jdoe&m=1');
    await page.waitForSelector('#chatBody .bub', { timeout: 8000 });
    const chat2 = await page.evaluate(() => document.querySelectorAll('#chatBody .bub.free').length);
    checa(chat2 === 0, `segunda conversa também sem bolha inteira legível (${chat2})`);

    // Unlock do chat → CTA (lead já capturado)
    await page.click('.chatlock .btn', { force: true });
    await page.waitForURL('**/cta.html*', { timeout: 8000 });
    checa(page.url().includes('cta.html'), 'unlock no chat leva ao CTA (e-mail já dado)');
    await page.waitForTimeout(1500);
    checa(page.url().includes('cta.html'), 'CTA aceita o lead e não devolve pro lead-capture');
    checa(!(await page.content()).includes('MOST CHOSEN — 94%'), 'CTA sem percentual inventado');
    checa(!(await page.content()).includes('Checkout pending'), 'CTA sem banner de env na cara do lead');
    checa((await page.content()).includes('Unlock the full report'), 'CTA no padrão Gram: título Unlock the full report');
    checa((await page.content()).includes('83% OFF'), 'CTA com 83% OFF no Complete');
    checa(/Best value/i.test(await page.content()), 'CTA com Best value no Complete');
    checa((await page.locator('.buy-go[data-plan="basic"]').count()) === 1, 'Basic tem botão de compra próprio');
    checa((await page.locator('.buy-go[data-plan="complete"]').count()) === 1, 'Complete tem botão de compra próprio');
    checa((await page.content()).includes('Unlocked only in Complete'), 'faixa só no Complete');
    checa((await page.content()).includes('vid-6a5af187a0145d87d1903f68'), 'CTA traz os vídeos de depoimento do Gram EN');
    checa((await page.content()).includes('$395+ in bonuses'), 'Complete empilha $395+ de bônus no molde do Gram');
    checa((await page.content()).includes('WhatsApp Spy add-on'), 'bônus do Complete inclui WhatsApp Spy');
    checa((await page.content()).includes('Instagram Spy'), 'bônus do Complete inclui Instagram Spy');
    checa((await page.content()).includes('Most chosen plan'), 'Complete marca o plano mais escolhido');
    checa(await page.isVisible('#contactsCard'), 'CTA mostra matches mais ativos');
    checa(await page.isVisible('#rcBubble'), 'CTA reconstrói mensagem apagada');
    await shot(page, '08-cta');

    // ─────────── 8. DECK (app.html) virou aba secundária ───────────
    await page.addInitScript(() => { Math.random = () => 0.9; });
    await page.goto(BASE + '/app.html?ig=jdoe');
    await page.waitForSelector('#deckWrap .swcard', { timeout: 15000 });
    await page.waitForTimeout(800);
    checa(!(await page.isVisible('#scMatches')) && !(await page.isVisible('#scProfile')),
        'app.html só tem deck/explore/likes (matches e profile viraram páginas)');
    const deckTxt = await page.textContent('#deckWrap');
    checa(/You Super Liked|You liked|You passed/.test(deckTxt), 'rótulos do deck em 1ª pessoa ("You Super Liked")');
    checa(await page.locator('#deckWrap .swcard .ag').count() === 0, 'swipe sem idade inventada');
    const deckNames = await page.$$eval('#deckWrap .swcard .nm', (els) =>
        els.map((e) => e.textContent.replace(/\s+/g, ' ').trim().split(/[\s.]+/)[0].toLowerCase()));
    checa(deckNames.every((n) => !matchNames.includes(n)),
        'swipe não reusa os nomes do direct');
    const deckSrc = await page.getAttribute('#deckWrap .swcard img', 'src');
    checa(/tinder-spy\/shared\/img\/faces|insta-stalker\/shared\/imagens/.test(deckSrc || ''),
        'deck usa fotos de stock, não following do Instagram');
    await page.click('.tab[data-tab="likes"]');
    await page.waitForTimeout(500);
    const likeNames = await page.$$eval('#likeGrid .nm', (els) =>
        els.map((e) => e.textContent.replace(/\s+/g, ' ').trim().split(/[\s.,]+/)[0].toLowerCase()));
    checa(likeNames.every((n) => !matchNames.includes(n)),
        'Likes You não reusa os nomes do direct');
    checa(likeNames.length >= 10, `Likes You mostra 12 faces (${likeNames.length})`);
    const likeSrcs = await page.$$eval('#likeGrid img', (els) => els.map((e) => e.getAttribute('src')));
    checa(new Set(likeSrcs).size === likeSrcs.length, 'Likes You não repete foto');
    checa(await page.locator('#likeGrid .liketile.real').count() >= 3, 'Likes You inclui pessoas do Instagram do alvo');
    await page.click('.tab[data-tab="discover"]');
    await page.waitForTimeout(300);
    for (let i = 0; i < 3; i++) {
        await page.click('#actions .act.nope');
        await page.waitForTimeout(700);
    }
    checa(!(await page.evaluate(() => document.getElementById('matchOv').classList.contains('show'))),
        'dislike (X) não abre overlay de match');
    const quandoAbriu = [];
    for (let i = 1; i <= 3; i++) {
        await page.click('#actions .act.like');
        await page.waitForTimeout(700);
        if (await page.evaluate(() => document.getElementById('matchOv').classList.contains('show'))) {
            quandoAbriu.push(i);
            if (i < 3) await page.evaluate(() => closeMatch());
        }
    }
    checa(quandoAbriu.length === 1 && quandoAbriu[0] === 3, 'terceiro like força o overlay de match');
    await shot(page, '09-deck-match');
    await page.click('#matchOv .mbtn.primary', { force: true });
    await page.waitForURL('**/matches.html*', { timeout: 8000 });
    checa(page.url().includes('matches.html'), 'botão do match leva à lista de matches (caminho principal)');

    // Abas Chat/Profile da tabbar são links entre páginas
    await page.goto(BASE + '/app.html?ig=jdoe');
    await page.waitForSelector('#deckWrap .swcard', { timeout: 15000 });
    await page.click('.tab[data-tab="profile"]');
    await page.waitForURL('**/profile.html*', { timeout: 8000 });
    checa(page.url().includes('profile.html'), 'aba Profile do deck leva a profile.html');
    await page.click('.tab[data-tab="discover"]');
    await page.waitForURL('**/app.html*', { timeout: 8000 });
    checa(page.url().includes('app.html'), 'aba Swipe do profile leva ao deck');

    // Escada de paredes: a 3ª endurece
    await page.evaluate(() => { TinderApp.openSheet('a', 'a'); TinderApp.closeSheet(); TinderApp.openSheet('b', 'b'); TinderApp.closeSheet(); TinderApp.openSheet('c', 'c'); });
    await page.waitForTimeout(500);
    checa(await page.isVisible('#sheetStats') && (await page.textContent('#sheetTitle')).includes('12%'),
        'terceira parede mostra os números e troca a promessa por "você viu 12%"');
    await page.evaluate(() => TinderApp.closeSheet());

    // Interrupção roteirizada (24s) na lista de matches
    await page.goto(BASE + '/matches.html?ig=jdoe');
    await page.waitForSelector('#appNotif.show', { timeout: 45000 });
    checa(await page.isVisible('#appNotif.show'), 'interrupção de nova mensagem chega na lista');
    await shot(page, '10-notificacao');

    // ─────────── 9. Prazo estourado fecha o grátis ───────────
    await page.evaluate(() => { localStorage.setItem('tinder_free_expired', '1'); localStorage.removeItem('tinder_lead_captured'); });
    await page.goto(BASE + '/profile.html?ig=jdoe');
    await page.waitForTimeout(1500);
    checa(page.url().includes('lead-capture.html'), 'com o prazo estourado e sem e-mail, o profile joga na captura');
    checa((await page.textContent('.urgency')).includes('expired'), 'lead-capture expirado assume "Hold expired"');
    await page.evaluate(() => localStorage.setItem('tinder_lead_captured', '1'));
    await page.goto(BASE + '/matches.html?ig=jdoe');
    await page.waitForTimeout(1500);
    checa(page.url().includes('cta.html'), 'com o prazo estourado e e-mail dado, matches joga direto no CTA');
    await shot(page, '11-gratis-fechado');

    // ─────────── 10. Sem foto (IG privado / WA sem picture) ───────────
    const ctx2 = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    });
    const page2 = await ctx2.newPage();
    page2.on('pageerror', (e) => erros.push('nophoto pageerror: ' + e.message));
    await stubNoPhoto(page2);
    await page2.addInitScript(() => {
        localStorage.setItem('tinder_target_gender', JSON.stringify('male'));
        localStorage.setItem('tinder_target_name', JSON.stringify('Jordan Doe'));
        localStorage.setItem('tinder_target_age', JSON.stringify(28));
        localStorage.setItem('tinder_ig', JSON.stringify('jdoe'));
        localStorage.setItem('tinder_phone', JSON.stringify('15551234567'));
        localStorage.setItem('tinder_app_deadline', JSON.stringify(Date.now() + 10 * 60 * 1000));
    });

    await page2.goto(BASE + '/phone.html');
    await page2.waitForSelector('#phone', { timeout: 8000 });
    await page2.selectOption('#countryCode', '+1');
    await page2.fill('#phone', '5551234567');
    await page2.click('#findBtn');
    await page2.waitForSelector('#confirm', { state: 'visible', timeout: 15000 });
    await page2.waitForTimeout(800);
    checa((await page2.textContent('#foundChip')).includes('PROFILE HIDDEN'),
        'sem foto: confirmação mostra PROFILE HIDDEN');
    checa((await page2.textContent('#foundChip')).toLowerCase().includes('suspicion'),
        'sem foto: chip fala higher suspicion');
    checa(await page2.isVisible('#avShield'), 'sem foto: shield/chama no lugar do rosto');
    checa(!(await page2.textContent('#cName')).includes('@'),
        'sem foto: nome não é o @ cru');
    await shot(page2, '12-sem-foto-confirm');

    await page2.goto(BASE + '/profile.html?ig=jdoe');
    await page2.waitForSelector('#profPhotos .pp', { timeout: 15000 });
    await page2.waitForTimeout(800);
    checa((await page2.textContent('.foundtag')).includes('PROFILE HIDDEN'),
        'perfil sem foto: selo PROFILE HIDDEN');
    checa(await page2.evaluate(() => {
        const img = document.getElementById('profPhoto');
        const hid = document.getElementById('profHidden');
        return hid && getComputedStyle(hid).display !== 'none'
            && (!img || getComputedStyle(img).display === 'none');
    }), 'hero do alvo sem rosto fake (chama + PROFILE HIDDEN)');
    checa((await page2.textContent('#fbSub')).toLowerCase().includes('suspicion'),
        'foundbar sem foto: higher suspicion');
    checa((await page2.textContent('#profPhotoHead')).includes('HIDDEN'),
        'perfil sem foto: álbum HIDDEN PHOTOS');
    checa(await page2.evaluate(() => {
        const tiles = [...document.querySelectorAll('#profPhotos .pp')];
        const stock = [...document.querySelectorAll('#profPhotos img')].some((i) =>
            /insta-stalker\/shared\/imagens\/(fw|fm|\d+mulher|men)/.test(i.src));
        return tiles.length >= 6 && tiles.filter((t) => t.classList.contains('ghost')).length >= 4 && !stock;
    }), 'sem foto/privado: tiles hidden, sem rostos de estoque no Tinder dele');
    await shot(page2, '13-sem-foto-profile');

    await page2.evaluate(() => localStorage.setItem('tinder_lead_captured', '1'));
    await page2.goto(BASE + '/matches.html?ig=jdoe');
    await page2.waitForSelector('#msgList .mrow', { timeout: 15000 });
    const matchSrcs = await page2.$$eval('#msgList .mrow img', (imgs) => imgs.map((i) => i.src));
    checa(matchSrcs.length >= 18, `matches sem foto do alvo ainda têm ${matchSrcs.length} avatares`);
    checa(matchSrcs.every((s) =>
        (/insta-stalker\/shared\/imagens\//.test(s) || /tinder-spy\/shared\/img\/faces\//.test(s))
        && !s.startsWith('data:')),
        'avatares dos matches são pool de pessoas');
    checa(new Set(matchSrcs).size >= 8, `fotos de matches não repetem o mesmo rosto (${new Set(matchSrcs).size} únicas)`);
    await shot(page2, '14-sem-foto-matches');

    await page2.goto(BASE + '/app.html?ig=jdoe');
    await page2.waitForSelector('#deckWrap .swcard', { timeout: 15000 });
    checa(await page2.evaluate(() => {
        const imgs = [...document.querySelectorAll('#deckWrap .swcard img')];
        return imgs.length > 0 && imgs.every((i) =>
            /tinder-spy\/shared\/img\/faces|insta-stalker\/shared\/imagens/.test(i.src));
    }), 'deck usa stock (faces ou pool) quando following vem vazio');
    await shot(page2, '15-sem-foto-deck');
    await ctx2.close();

    await browser.close();
    srv.close();

    console.log('\n═══════════ PASSOU ═══════════');
    ok.forEach((m) => console.log('  ✓ ' + m));
    if (falhou.length) {
        console.log('\n═══════════ FALHOU ═══════════');
        falhou.forEach((m) => console.log('  ✗ ' + m));
    }
    if (erros.length) {
        console.log('\n═══════════ ERROS DE JS ═══════════');
        [...new Set(erros)].slice(0, 25).forEach((m) => console.log('  ! ' + m));
    }
    console.log(`\n${ok.length} ok · ${falhou.length} falhas · ${new Set(erros).size} erros de js`);
    console.log('screenshots: ' + SHOTS);
    process.exit(falhou.length ? 1 : 0);
})();
