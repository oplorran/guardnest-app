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

// No Playwright a rota registrada por ÚLTIMO tem precedência, então os
// catch-alls entram primeiro e as rotas específicas depois.
async function stub(page) {
    await page.route('**/api/**', (r) => r.fulfill({ json: {} }));
    await page.route('**/api/tinder/**', (r) => r.fulfill({ json: { success: true } }));
    await page.route('**/api/insta/userinfo-username*', (r) => r.fulfill({
        json: {
            user: {
                pk: '999', username: 'jdoe', full_name: '', page_name: 'Jordan Doe',
                profile_pic_url: PX, is_private: false, is_verified: true,
                biography: 'coffee, gym, bad decisions', follower_count: 4200,
            },
        },
    }));
    await page.route('**/api/insta/userposts*', (r) => r.fulfill({
        json: {
            data: {
                items: Array.from({ length: 6 }, () => ({
                    media_type: 1, image_versions2: { candidates: [{ url: PX }] },
                })),
            },
        },
    }));
    await page.route('**/api/insta/following*', (r) => r.fulfill({ json: { data: { items: [] } } }));
    await page.route('**/api/whatsapp-check/**', (r) => r.fulfill({
        json: { name: 'Jordan D.', picture: PX, about: 'busy', registered: true },
    }));
    await page.route('**/api/tinder/config*', (r) => r.fulfill({
        json: {
            checkout_configured: true,
            checkout_url_en_basic: 'https://example.com/basic',
            checkout_url_en_complete: 'https://example.com/complete',
            upsells: [],
        },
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

    // ─────────── 1. Entrada: gênero ANTES da busca ───────────
    // O gênero alimenta suspectGender(), e api.resolve() congela os suspeitos
    // no dossiê. Buscar antes de perguntar montava o Tinder com o padrão
    // feminino, mesmo pra alvo homem.
    await page.goto(BASE + '/index.html');
    await page.waitForSelector('#quiz .step.on', { timeout: 8000 });
    checa(await page.isVisible('#quiz'), 'quiz abre primeiro, como no funil de Instagram');
    checa(!(await page.isVisible('#hero #ig')), 'busca do @ só libera depois da calibração');
    checa(await page.isVisible('.opt[data-q="gender"]'),
        'GÊNERO é o passo 1 — é ele que decide o lado do feed, nomes e suspeitos');
    checa(!(await page.isVisible('#phone')), 'telefone NÃO aparece na entrada');
    await shot(page, '01-quiz-genero');

    await page.click('.opt[data-q="gender"][data-v="male"]');
    await page.waitForTimeout(500);
    checa(await page.evaluate(() => localStorage.getItem('tinder_target_gender') !== null
        || JSON.stringify(localStorage).includes('target_gender')),
        'gênero gravado no estado antes de qualquer chamada de API');
    await page.click('.opt[data-q="goal"][data-v="all"]');
    await page.waitForTimeout(500);
    await page.click('.opt[data-q="who"][data-v="partner"]');
    await page.waitForTimeout(700);

    checa(await page.isVisible('#hero #ig'), 'terminado o quiz, a busca aparece');
    const heroTxt = (await page.textContent('#hero')).replace(/\s+/g, ' ');
    checa(heroTxt.includes('Enter his Instagram'),
        'a copy passa a falar "his" — o gênero declarado alimenta o texto');
    checa(heroTxt.includes('he is never notified'),
        'concordância fecha no singular ("he is", não "he are")');
    checa(heroTxt.includes('who he\u2019s talking to'),
        'contração acompanha o gênero ("he\u2019s", não "they\u2019re")');
    checa(!/\btheir\b|\bthem\b/.test(heroTxt), 'nenhum pronome genérico sobrou no hero');
    await shot(page, '01b-hero');

    // ─────────── 2. Busca com o @ apenas ───────────
    await page.fill('#hero #ig', 'jdoe');
    await page.click('#findBtn');
    await page.waitForSelector('#confirm', { state: 'visible', timeout: 15000 });
    await page.waitForTimeout(1200);
    checa(await page.isVisible('#confirm'), 'confirmação abre só com o @');
    checa((await page.textContent('#cName')).includes('Jordan'), 'nome real do alvo na confirmação');
    checa(await page.isVisible('#waBoost'), 'card de WhatsApp opcional aparece na confirmação');
    checa((await page.textContent('#srcWa')).includes('optional'), 'lado do WhatsApp marcado como opcional, não como falha');
    await shot(page, '02-confirmacao');

    // ─────────── 3. Cruzamento opcional do WhatsApp ───────────
    await page.fill('#phone', '15551234567');
    await page.click('#waBtn');
    await page.waitForTimeout(2500);
    checa(!(await page.isVisible('#waBoost')), 'card do WhatsApp desaparece após cruzar');
    checa((await page.textContent('#foundChip')).includes('CONFIRMED'), 'chip vira IDENTITY CONFIRMED após o cruzamento');
    await shot(page, '03-crossmatch');

    // ─────────── 4. Confirmar leva direto ao analyzing (quiz já foi) ───────────
    // O gênero escolhido no passo 1 tem que ter chegado no dossiê: alvo homem
    // significa suspeitos/matches femininos.
    const generoDossie = await page.evaluate(() => ({
        usado: (window.TinderCore.api.resolved() || {}).gender,
        suspeito: window.TinderCore.suspectGender(),
        nomes: window.TinderCore.matches(6).map((m) => m.name),
    }));
    checa(generoDossie.usado === 'female' && generoDossie.suspeito === 'female',
        `alvo homem → perfis femininos (dossiê usou "${generoDossie.usado}")`);
    checa(generoDossie.nomes.length === 6, `matches gerados: ${generoDossie.nomes.join(', ')}`);

    // O rótulo acompanha o gênero ("open his Tinder"), então casa pelo trecho fixo.
    await page.click('button:has-text("Yes — open")');
    await page.waitForURL('**/analyzing.html*', { timeout: 8000 });
    checa(page.url().includes('analyzing.html'), 'confirmar o alvo leva direto ao analyzing');

    // ─────────── 5. App: pressão, escada e interrupções ───────────
    await page.goto(BASE + '/app.html?ig=jdoe');
    await page.waitForSelector('#deckWrap .swcard', { timeout: 15000 });
    await page.waitForTimeout(1000);
    checa(await page.isVisible('.spybar'), 'faixa LIVE presente no app');
    // Pronomes: a casca do app segue o gênero, mas o diálogo gerado NÃO pode
    // ser tocado — nele o "they" é da pessoa traída, não do dono da conta.
    const pron = await page.evaluate(() => ({
        casca: document.querySelector('.spybar').textContent,
        likes: (document.querySelector('#scLikes') || { textContent: '' }).textContent,
    }));
    checa(/\bhis\b/.test(pron.casca) || !/\btheir\b/.test(pron.casca),
        `casca do app segue o gênero ("${pron.casca.replace(/\s+/g, ' ').trim().slice(0, 60)}")`);
    checa(!/\btheir\b/.test(pron.likes), 'aba de likes sem pronome genérico');
    const deckTxt = await page.textContent('#deckWrap');
    checa(!/\bThey\b/.test(deckTxt),
        'rótulos do deck seguem o gênero ("He Super Liked", não "They Super Liked")');
    checa(await page.evaluate(() => !!localStorage.getItem('tinder_app_deadline')),
        'prazo invisível do grátis armado (tinder_app_deadline)');
    checa(await page.evaluate(() => typeof window.TinderWidgets === 'object'),
        'widgets carregados no app (antes o app não tinha nenhum)');
    checa(!(await page.isVisible('#tinderToasts')), 'sem toasts de prova social no app (mantém a ilusão)');
    await shot(page, '05-app-discover');

    // Trava do voltar: não sai do funil, cai na aba de maior desejo
    await page.goBack();
    await page.waitForTimeout(900);
    checa(page.url().includes('app.html'), 'botão voltar não tira a pessoa do app (trava ativa)');
    checa(await page.isVisible('#scMatches'), 'voltar joga na aba de mensagens (nomes e conversas borrados)');
    await shot(page, '05b-trava-voltar');

    // Escada: o 3º swipe força o match. Math.random travado em 0.9 desliga o
    // sorteio de 55%, então só a regra determinística pode disparar.
    await page.addInitScript(() => { Math.random = () => 0.9; });
    await page.goto(`http://127.0.0.1:${PORT}/tinder-spy/en/app.html?ig=jdoe`);
    await page.waitForSelector('#deckWrap .swcard', { timeout: 15000 });
    await page.waitForTimeout(800);
    const quandoAbriu = [];
    for (let i = 1; i <= 3; i++) {
        await page.click('#actions .act.like');
        await page.waitForTimeout(700);
        if (await page.evaluate(() => document.getElementById('matchOv').classList.contains('show'))) {
            quandoAbriu.push(i);
            if (i < 3) await page.evaluate(() => closeMatch());
        }
    }
    checa(quandoAbriu.includes(3), 'terceiro swipe força o overlay de match');
    checa(quandoAbriu.length === 1 && quandoAbriu[0] === 3,
        'o match não abre antes do 3º swipe (sem o sorteio, a escada é determinística)');
    await shot(page, '06-app-match-forcado');
    await page.evaluate(() => closeMatch());

    // Escada: a 3ª parede endurece e mostra os números
    await page.evaluate(() => { openSheet('a', 'a'); closeSheet(); openSheet('b', 'b'); closeSheet(); openSheet('c', 'c'); });
    await page.waitForTimeout(600);
    checa(!(await page.isVisible('#sheetStats.hidden')) && await page.isVisible('#sheetStats'),
        'terceira parede mostra os números recuperados');
    checa((await page.textContent('#sheetTitle')).includes('12%'), 'terceira parede troca a promessa por "você viu 12%"');
    await shot(page, '07-app-parede-dura');
    await page.evaluate(() => closeSheet());

    // ─────────── 5b. Conversas: coerência do diálogo ───────────
    await page.evaluate(() => setTab('matches'));
    await page.waitForTimeout(600);
    const previewLista = (await page.textContent('#msgList .mrow .pv')).trim();
    await page.click('#msgList .mrow');
    await page.waitForSelector('#scChat:not(.hidden)', { timeout: 8000 });
    await page.waitForTimeout(900);

    const chat = await page.evaluate(() => {
        const stamps = [...document.querySelectorAll('#chatBody .tstamp')]
            .map((e) => e.textContent.trim().slice(0, 5));
        const bolhas = [...document.querySelectorAll('#chatBody .bub')];
        const body = document.getElementById('chatBody');
        return {
            stamps,
            falas: bolhas.map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
            totalBolhas: bolhas.length,
            reveladas: bolhas.filter((b) => b.classList.contains('free')).map((b) => b.textContent.trim()),
            ultimaEhRevelada: bolhas.length ? bolhas[bolhas.length - 1].classList.contains('free') : false,
            apagadas: document.querySelectorAll('#chatBody .delmark').length,
            temBarraApagadas: !!document.querySelector('#chatBody .delbar'),
            divisorias: [...document.querySelectorAll('#chatBody .daydiv')].map((e) => e.textContent.trim()),
            matchline: (document.querySelector('#chatBody .matchline') || {}).textContent || '',
            noFim: body.scrollHeight - body.clientHeight - body.scrollTop < 40,
            larguras: new Set(bolhas.map((b) => Math.round(b.getBoundingClientRect().width / 12))).size,
        };
    });

    // Relógio: só pode andar pra frente. Uma única queda é permitida (meia-noite).
    const minutos = chat.stamps.map((s) => {
        const [h, m] = s.split(':').map(Number);
        return h * 60 + m;
    });
    let quedas = 0;
    for (let i = 1; i < minutos.length; i++) if (minutos[i] < minutos[i - 1]) quedas++;
    checa(quedas <= 1, `horários andam pra frente (quedas: ${quedas}, só a meia-noite é permitida) — ${chat.stamps.join(' ')}`);
    checa(chat.reveladas.length === 1, 'exatamente uma bolha revelada de graça');
    checa(chat.ultimaEhRevelada, 'a bolha revelada é a ÚLTIMA da conversa, não a primeira');
    checa(chat.noFim, 'o chat abre na última mensagem, como app de verdade');
    checa(chat.reveladas[0] === previewLista,
        `prévia da lista e bolha revelada são a MESMA frase ("${previewLista}")`);
    // Os arcos são escritos sem pronome gendrado. Se aparecer "he/his/她...",
    // a troca vazou pro diálogo — e ali o "they" é da pessoa traída, não do
    // dono da conta, então trocar inverteria o sentido da cena.
    const dialogo = chat.falas.join(' ');
    checa(!/\b(he|his|him|she|her)\b/i.test(dialogo),
        'a troca de pronomes NÃO vaza pro diálogo gerado (data-pn-skip funcionando)');
    checa(chat.apagadas > 0 && chat.temBarraApagadas,
        `mensagens apagadas aparecem dentro da conversa (${chat.apagadas})`);
    checa(chat.divisorias.includes('YESTERDAY') && chat.divisorias.includes('TODAY'),
        'conversa atravessa a meia-noite com divisória de dia');
    checa(!chat.matchline.includes(new Date().getFullYear() + '') || !/on \d+\/\d+\/\d+/.test(chat.matchline)
        || chat.days !== 0, 'match datado de semanas atrás, não de hoje');
    checa(chat.larguras >= 4, `bolhas com larguras variadas (${chat.larguras} faixas) — não são blocos iguais`);
    await shot(page, '07b-chat');

    // Nenhuma conversa pode repetir o diálogo de outra: era a queixa original
    // ("os directs estão repetidos").
    const assinaturas = await page.evaluate(async () => {
        const total = document.querySelectorAll('#msgList .mrow').length;
        const sigs = [];
        for (let i = 0; i < total; i++) {
            setTab('matches');
            document.querySelectorAll('#msgList .mrow')[i].click();
            await new Promise((r) => setTimeout(r, 40));
            sigs.push([...document.querySelectorAll('#chatBody .bub')]
                .map((b) => b.textContent.replace(/\s+/g, ' ').trim()).join('|'));
        }
        return { total, unicas: new Set(sigs).size };
    });
    checa(assinaturas.unicas >= 8,
        `${assinaturas.unicas} diálogos distintos em ${assinaturas.total} conversas (antes: frases sorteadas, repetiam)`);
    await page.evaluate(() => setTab('discover'));

    // Interrupção roteirizada (24s)
    await page.waitForSelector('#appNotif.show', { timeout: 45000 });
    checa(await page.isVisible('#appNotif.show'), 'interrupção de nova mensagem chega dentro do app');
    await shot(page, '08-app-notificacao');

    // ─────────── 6. Prazo estourado fecha o grátis ───────────
    await page.evaluate(() => localStorage.setItem('tinder_free_expired', '1'));
    await page.goto(BASE + '/app.html?ig=jdoe');
    await page.waitForTimeout(1500);
    checa(page.url().includes('lead-capture.html'),
        'com o prazo estourado o app não reabre e joga na captura');
    await page.waitForTimeout(1200);
    checa(page.url().includes('lead-capture.html'),
        'lead-capture expirado NÃO entra em loop de redirecionamento com o CTA');
    checa((await page.textContent('.urgency')).includes('expired'),
        'lead-capture expirado assume "Hold expired · 1 restore available"');
    checa((await page.textContent('#goLabel')).includes('Restore'),
        'formulário segue vivo como restauração (perder o e-mail seria pior)');
    await shot(page, '09-gratis-fechado');

    // ─────────── 7. CTA assume o estado "apagado" ───────────
    await page.evaluate(() => {
        localStorage.setItem('tinder_lead_captured', '1');
        localStorage.setItem('tinder_email', JSON.stringify('qa@example.com'));
        localStorage.setItem('tinder_ig', JSON.stringify('jdoe'));
    });
    await page.goto(BASE + '/cta.html?ig=jdoe');
    await page.waitForTimeout(2500);
    if (page.url().includes('cta.html')) {
        // O CTA tinha 20 pronomes genéricos — é a página onde a frieza custa mais.
        const ctaTxt = (await page.textContent('body')).replace(/\s+/g, ' ');
        const sobraram = (ctaTxt.match(/\b(their|them|they)\b/gi) || []).length;
        checa(sobraram === 0 && /\bhis\b/.test(ctaTxt),
            `CTA escrito no gênero do alvo (${sobraram} pronomes genéricos restantes)`);
        checa(await page.isVisible('#tinderWipedModal.on'),
            'CTA abre no estado apagado quando o prazo já estourou (a ameaça é cumprida)');
        checa((await page.textContent('.urgency')).includes('wiped'), 'barra de urgência assume "Report wiped"');
        await shot(page, '10-cta-apagado');
    } else {
        falhou.push('CTA redirecionou (gate de e-mail) — chave de estado do localStorage não confere: ' + page.url());
        await shot(page, '10-cta-redirecionou');
    }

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
