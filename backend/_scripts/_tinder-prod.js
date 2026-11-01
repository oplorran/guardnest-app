/**
 * Percorre o funil Tinder INTEIRO em producao, etapa por etapa, como um
 * celular real vindo de anuncio. Coleta erro de JS, requisicao quebrada e
 * confere os elementos-chave de cada tela.
 *
 *   node _scripts/_tinder-prod.js <CLOAKING_BYPASS_TOKEN> [@alvo]
 *
 * O caminho servido e /tinder-en (server.js monta backend/public/tinder-spy/en
 * ali) — /tinder-spy/en NAO existe pra HTML, so /tinder-spy/shared pros assets.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright');

const TOKEN = process.argv[2] || '';
const ALVO = (process.argv[3] || 'oplorran').replace(/^@+/, '');
const BASE = 'https://go.zappdetect.com/tinder-en';
const SHOTS = path.join(os.tmpdir(), 'tinder-prod');

function url(p, extra) {
    const u = new URL(BASE + p);
    u.searchParams.set('fbclid', 'IwZXHqa' + Date.now().toString(36));
    if (TOKEN) u.searchParams.set('cb', TOKEN);
    Object.entries(extra || {}).forEach(([k, v]) => u.searchParams.set(k, v));
    return u.toString();
}

const erros = [];
const quebradas = [];
const achados = [];
const ok = (m) => achados.push('  ok    ' + m);
const nok = (m) => achados.push('  FALHA ' + m);
const info = (m) => achados.push('  ·     ' + m);

async function etapa(nome, fn) {
    achados.push('\n─── ' + nome + ' ───');
    try {
        await fn();
    } catch (e) {
        nok(nome + ': ' + e.message.split('\n')[0]);
    }
}

(async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const browser = await chromium.launch();
    const ctx = await browser.newContext({
        viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
            + '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        locale: 'en-US', timezoneId: 'America/New_York',
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') erros.push('console: ' + m.text().slice(0, 160)); });
    page.on('response', (r) => {
        if (r.status() >= 400 && !r.url().includes('facebook')) {
            quebradas.push(r.status() + ' ' + r.url().replace('https://go.zappdetect.com', '').slice(0, 110));
        }
    });
    const shot = (n) => page.screenshot({ path: path.join(SHOTS, n + '.png') });

    // ══════════ 1. ENTRADA / CLOAKER / QUIZ ══════════
    await etapa('1. Entrada + cloaker + quiz', async () => {
        await page.goto(url('/index.html'), { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(2500);
        const real = await page.evaluate(() => !!document.getElementById('quiz'));
        if (!real) { nok('cloaker BLOQUEOU — servindo pagina white: ' + await page.title()); return; }
        ok('cloaker liberado, pagina real servida');

        const quizVisivel = await page.isVisible('#quiz');
        const heroVisivel = await page.isVisible('#hero #ig');
        if (quizVisivel && !heroVisivel) ok('quiz abre primeiro, busca escondida');
        else nok(`ordem errada (quiz=${quizVisivel} hero=${heroVisivel})`);

        const g = await page.isVisible('.opt[data-q="gender"]');
        g ? ok('genero e o passo 1') : nok('passo 1 nao e o genero');
        await shot('01-quiz-genero');

        await page.click('.opt[data-q="gender"][data-v="male"]');
        await page.waitForTimeout(600);
        await page.click('.opt[data-q="goal"][data-v="all"]');
        await page.waitForTimeout(600);
        await page.click('.opt[data-q="who"][data-v="partner"]');
        await page.waitForTimeout(900);

        const gravado = await page.evaluate(() => localStorage.getItem('tinder_target_gender'));
        gravado ? ok('genero gravado: ' + gravado) : nok('genero NAO foi gravado');

        const hero = (await page.textContent('#hero')).replace(/\s+/g, ' ');
        hero.includes('Enter his Instagram') ? ok('copy gendrada: "Enter his Instagram"')
            : nok('copy nao gendrou: ' + hero.slice(0, 70));
        const sobra = (hero.match(/\b(their|them|they)\b/gi) || []).length;
        sobra === 0 ? ok('nenhum pronome generico no hero') : nok(sobra + ' pronomes genericos no hero');
        await shot('02-hero');
    });

    // ══════════ 2. BUSCA + CONFIRMACAO ══════════
    await etapa('2. Busca com o @ e confirmacao', async () => {
        await page.fill('#hero #ig', ALVO);
        const t0 = Date.now();
        await page.click('#findBtn');
        await page.waitForSelector('#confirm', { state: 'visible', timeout: 60000 });
        await page.waitForTimeout(4000);
        info(`resolveu em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

        const nome = (await page.textContent('#cName')).trim();
        const chip = (await page.textContent('#foundChip')).trim();
        info('alvo: ' + nome);
        info('chip: ' + chip);
        nome.startsWith('@') ? nok('nome real NAO veio — caiu no @') : ok('nome real do alvo na tela');

        const temFoto = await page.isVisible('#avatarWrap');
        const temEscudo = await page.isVisible('#avShield');
        temFoto ? ok('foto real carregou') : nok('foto real NAO carregou (escudo=' + temEscudo + ')');

        const waVisivel = await page.isVisible('#waBoost');
        info('card de WhatsApp visivel: ' + waVisivel + (waVisivel ? ' (hoje e OPCIONAL)' : ''));
        await shot('03-confirmacao');
    });

    // ══════════ 3. ANALYZING ══════════
    await etapa('3. Analyzing (teatro do scan)', async () => {
        await page.click('button:has-text("Yes — open")');
        await page.waitForURL('**/analyzing.html*', { timeout: 20000 });
        ok('confirmar leva ao analyzing');
        await page.waitForTimeout(9000);
        const txt = (await page.textContent('body')).replace(/\s+/g, ' ');
        const sobra = (txt.match(/\b(their|them|they)\b/gi) || []).length;
        sobra === 0 ? ok('analyzing gendrado') : nok(sobra + ' pronomes genericos no analyzing');
        const ppVisivel = await page.isVisible('#ppCard');
        info('secao "syncing photos" visivel: ' + ppVisivel);
        if (ppVisivel) {
            const n = await page.evaluate(() => document.querySelectorAll('#ppGrid img').length);
            n ? ok(n + ' fotos reais sincronizadas') : nok('secao aberta mas SEM fotos');
        }
        await shot('04-analyzing');
    });

    // ══════════ 4. APP: todas as abas ══════════
    await etapa('4. App — as 5 abas', async () => {
        await page.goto(url('/app.html', { ig: ALVO }), { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('#deckWrap .swcard', { timeout: 45000 });
        await page.waitForTimeout(2500);

        const deck = await page.textContent('#deckWrap');
        /\bThey\b/.test(deck) ? nok('deck ainda diz "They"') : ok('rotulos do deck gendrados');
        await shot('05-app-swipe');

        for (const [aba, sel] of [['explore', '#scExplore'], ['likes', '#scLikes'], ['matches', '#scMatches'], ['profile', '#scProfile']]) {
            await page.evaluate((a) => setTab(a), aba);
            await page.waitForTimeout(1200);
            const vis = await page.isVisible(sel);
            const vazio = await page.evaluate((s) => (document.querySelector(s) || {}).innerText === '', sel);
            vis && !vazio ? ok('aba ' + aba + ' renderiza') : nok('aba ' + aba + ' vazia ou escondida');
            await shot('06-app-' + aba);
        }
    });

    // ══════════ 5. CHAT ══════════
    await etapa('5. Conversa', async () => {
        await page.evaluate(() => setTab('matches'));
        await page.waitForTimeout(800);
        await page.evaluate(() => document.querySelectorAll('#msgList .mrow')[0].click());
        await page.waitForTimeout(1500);
        const c = await page.evaluate(() => {
            const body = document.getElementById('chatBody');
            const b = [...document.querySelectorAll('#chatBody .bub')];
            return {
                stamps: [...document.querySelectorAll('#chatBody .tstamp')].map((e) => e.textContent.trim().slice(0, 5)),
                falas: b.map((x) => x.textContent.replace(/\s+/g, ' ').trim()),
                reveladaNoFim: b.length && b[b.length - 1].classList.contains('free'),
                apagadas: document.querySelectorAll('#chatBody .delmark').length,
                noFim: body.scrollHeight - body.clientHeight - body.scrollTop < 40,
                colapsadas: b.filter((x) => x.getBoundingClientRect().height < 6).length,
            };
        });
        const mins = c.stamps.map((s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; });
        let quedas = 0;
        for (let i = 1; i < mins.length; i++) if (mins[i] < mins[i - 1]) quedas++;
        quedas <= 1 ? ok('horarios andam pra frente') : nok(`relogio anda pra tras (${quedas} quedas)`);
        c.reveladaNoFim ? ok('fala revelada no fim da thread') : nok('fala revelada fora do fim');
        c.noFim ? ok('chat abre na ultima mensagem') : nok('chat abre no topo');
        c.apagadas ? ok(c.apagadas + ' marcas de "apagada e recuperada"') : nok('nenhuma marca de apagada');
        c.colapsadas ? nok(c.colapsadas + ' bolhas colapsadas') : ok('nenhuma bolha colapsada');
        info('dialogo: ' + c.falas.slice(0, 4).join(' / '));
        await shot('07-chat');
    });

    // ══════════ 6. LEAD CAPTURE ══════════
    await etapa('6. Captura de e-mail', async () => {
        await page.goto(url('/lead-capture.html', { ig: ALVO }), { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(2500);
        const txt = (await page.textContent('body')).replace(/\s+/g, ' ');
        const sobra = (txt.match(/\b(their|them|they)\b/gi) || []).length;
        sobra === 0 ? ok('lead-capture gendrado') : nok(sobra + ' pronomes genericos');
        await shot('08-lead-capture');
        await page.fill('#email', 'qa+prod@zappdetect.com');
        await page.click('#goBtn');
        await page.waitForURL('**/cta.html*', { timeout: 25000 });
        ok('e-mail leva ao CTA');
    });

    // ══════════ 7. CTA ══════════
    await etapa('7. Pagina de venda', async () => {
        await page.waitForTimeout(3500);
        const txt = (await page.textContent('body')).replace(/\s+/g, ' ');
        const sobra = (txt.match(/\b(their|them|they)\b/gi) || []).length;
        sobra === 0 ? ok('CTA gendrado') : nok(sobra + ' pronomes genericos no CTA');
        const cfg = await page.evaluate(() => fetch('/api/tinder/config').then((r) => r.json()).catch(() => null));
        if (cfg) {
            cfg.checkout_configured ? ok('checkout configurado')
                : nok('checkout NAO configurado — produtos da PerfectPay nao existem');
            info(`precos: basic $${cfg.price_basic} · complete $${cfg.price_complete} · upsells ${(cfg.upsells || []).length}`);
        }
        await shot('09-cta');
    });

    // ══════════ 8. UPSELLS ══════════
    await etapa('8. Upsells', async () => {
        for (let i = 1; i <= 7; i++) {
            await page.goto(url(`/upsell/up${i}/`), { waitUntil: 'domcontentloaded', timeout: 30000 });
            await page.waitForTimeout(1800);
            const h = (await page.textContent('h1').catch(() => '')) || '';
            const preco = await page.evaluate(() => (document.body.innerText.match(/\$\d+/g) || []).slice(0, 3).join(' '));
            const generico = /\b(their|them|they)\b/i.test(await page.textContent('body'));
            info(`up${i}: "${h.replace(/\s+/g, ' ').trim().slice(0, 52)}" ${preco}${generico ? '  [pronome generico]' : ''}`);
            if (i === 1) await shot('10-upsell-up1');
        }
        await page.goto(url('/upsell/thankyou.html'), { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(1200);
        ok('thankyou abre');
        await shot('11-thankyou');
    });

    await browser.close();

    console.log('\n════════════ FUNIL TINDER EM PRODUCAO ════════════');
    console.log('base: ' + BASE + '  ·  alvo: @' + ALVO);
    achados.forEach((l) => console.log(l));

    console.log('\n─── erros de JS ───');
    const uniq = [...new Set(erros)];
    uniq.length ? uniq.slice(0, 15).forEach((e) => console.log('  ! ' + e)) : console.log('  nenhum');

    console.log('\n─── requisicoes quebradas ───');
    const uq = [...new Set(quebradas)];
    uq.length ? uq.slice(0, 20).forEach((e) => console.log('  ! ' + e)) : console.log('  nenhuma');

    const falhas = achados.filter((a) => a.includes('FALHA')).length;
    console.log(`\n${achados.filter((a) => a.includes('ok    ')).length} ok · ${falhas} falhas`);
    console.log('screenshots: ' + SHOTS);
})();
