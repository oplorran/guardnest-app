/**
 * Confere o funil Tinder EM PRODUÇÃO com um acesso realista de celular.
 * Passa o token do cloaker quando disponível:
 *   node _scripts/_tinder-prod.js <CLOAKING_BYPASS_TOKEN> [telefone-do-alvo]
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const TOKEN = process.argv[2] || '';
const BASE = 'https://go.zappdetect.com/tinder-spy/en';
const SHOTS = path.join(require('os').tmpdir(), 'tinder-prod');

function url(p) {
    const u = new URL(BASE + p);
    u.searchParams.set('fbclid', 'IwZXHqa' + Date.now().toString(36));
    if (TOKEN) u.searchParams.set('cb', TOKEN);
    return u.toString();
}

(async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const browser = await chromium.launch();
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
            + '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
        locale: 'en-US', timezoneId: 'America/New_York',
    });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') erros.push('console: ' + m.text()); });

    await page.goto(url('/index.html'), { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(2500);
    const titulo = await page.title();
    const temNovo = await page.evaluate(() => !!document.querySelector('#gpick'));
    console.log('título servido :', titulo);
    console.log('cloaker         :', temNovo ? 'PASSOU — página real' : 'BLOQUEOU — página white');
    await page.screenshot({ path: path.join(SHOTS, '01-prod-hero.png') });

    if (temNovo) {
        const h1 = (await page.textContent('h1')).replace(/\s+/g, ' ').trim();
        console.log('headline        :', h1);
        console.log('página 1 (gênero):', await page.isVisible('#gpick .opt[data-v="male"]') ? 'ok' : 'NÃO é a primeira página');

        // Página 1 (index): gênero → who.html (nome + idade) → search.html
        await page.click('#gpick .opt[data-v="male"]');
        await page.waitForURL('**/who.html*', { timeout: 8000 });
        await page.waitForSelector('#fullName', { timeout: 8000 });
        console.log('página 2 (nome)  :', (await page.isVisible('#fullName')) && (await page.isVisible('#age'))
            ? 'nome + idade (ok)' : 'FALTA campo na who.html');
        await page.fill('#fullName', 'Jordan Doe');
        await page.fill('#age', '28');
        await page.click('#nextBtn');
        await page.waitForURL('**/search.html*', { timeout: 8000 });
        await page.waitForSelector('#ig', { timeout: 8000 });
        console.log('página 3 (IG)    :', (await page.isVisible('#ig')) && !(await page.$('#phone'))
            ? 'só Instagram (ok)' : 'search.html ainda mistura os campos');
        await page.fill('#ig', 'oplorran');
        await page.click('#nextBtn');
        await page.waitForURL('**/phone.html*', { timeout: 8000 });
        await page.waitForSelector('#phone', { timeout: 8000 });
        console.log('página 3 (WA)    :', (await page.isVisible('#phone')) && !(await page.$('#ig'))
            ? 'só WhatsApp (ok)' : 'FALTA campo na phone.html');
        const rawPhone = String(process.argv[3] || '5511999999999').replace(/\D/g, '');
        if (rawPhone.startsWith('55') && rawPhone.length >= 12) {
            await page.selectOption('#countryCode', '+55');
            await page.fill('#phone', rawPhone.replace(/^55/, ''));
        } else {
            await page.fill('#phone', rawPhone);
        }
        await page.click('#findBtn');
        await page.waitForSelector('#confirm', { state: 'visible', timeout: 40000 });
        await page.waitForTimeout(4000);
        console.log('alvo resolvido  :', (await page.textContent('#cName')).trim());
        console.log('chip            :', (await page.textContent('#foundChip')).trim());
        await page.screenshot({ path: path.join(SHOTS, '02-prod-confirmacao.png') });

        await page.click('button:has-text("Yes — open")');
        await page.waitForURL('**/analyzing.html*', { timeout: 20000 });
        console.log('analyzing       : ok');

        // Vai direto ao perfil (o analyzing leva 36s)
        await page.goto(url('/profile.html') + '&ig=oplorran', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#profPhotos .pp', { timeout: 40000 });
        await page.waitForTimeout(2500);
        const prazo = await page.evaluate(() => !!localStorage.getItem('tinder_app_deadline'));
        console.log('profile         :', (await page.textContent('#profName')).trim(), '·', (await page.textContent('.foundtag')).trim());
        console.log('prazo invisível :', prazo ? 'armado' : 'NÃO armado');
        console.log('fotos reais     :', await page.evaluate(() => document.querySelectorAll('#profPhotos .pp.real').length));
        await page.screenshot({ path: path.join(SHOTS, '03-prod-profile.png') });

        // CTA do perfil → e-mail (next=matches)
        await page.click('#unlockBtn', { force: true });
        await page.waitForURL('**/lead-capture.html*', { timeout: 20000 });
        console.log('lead-capture    :', page.url().includes('next=matches') ? 'ok (next=matches)' : 'SEM next=matches');
        await page.fill('#email', 'qa+tinder@example.com');
        await page.click('#go', { force: true });
        await page.waitForURL('**/matches.html*', { timeout: 20000 });
        console.log('matches         : ok');
        await page.waitForSelector('#msgList .mrow', { timeout: 40000 });
        await page.waitForTimeout(1500);
        await page.screenshot({ path: path.join(SHOTS, '04-prod-matches.png') });

        // Conversa: o diálogo tem que responder a si mesmo e o relógio andar pra frente.
        await page.click('#msgList .mrow');
        await page.waitForURL('**/chat.html*', { timeout: 20000 });
        await page.waitForSelector('#chatBody .bub', { timeout: 20000 });
        await page.waitForTimeout(1500);
        const chat = await page.evaluate(() => {
            const body = document.getElementById('chatBody');
            const bolhas = [...document.querySelectorAll('#chatBody .bub')];
            return {
                stamps: [...document.querySelectorAll('#chatBody .tstamp')].map((e) => e.textContent.trim().slice(0, 5)),
                falas: bolhas.map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
                livres: bolhas.filter((b) => b.classList.contains('free')).length,
                ultimaEhRevelada: bolhas.length && bolhas[bolhas.length - 1].classList.contains('free'),
                apagadas: document.querySelectorAll('#chatBody .delmark').length,
                noFim: body.scrollHeight - body.clientHeight - body.scrollTop < 40,
                colapsadas: bolhas.filter((b) => b.getBoundingClientRect().height < 6).length,
            };
        });
        const mins = chat.stamps.map((s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; });
        let quedas = 0;
        for (let i = 1; i < mins.length; i++) if (mins[i] < mins[i - 1]) quedas++;
        console.log('horários chat   :', chat.stamps.join(' '));
        console.log('  andam p/frente:', quedas <= 1 ? 'sim' : `NÃO (${quedas} quedas)`);
        console.log('  livres         :', chat.livres, '(esperado 4 na 1ª conversa)');
        console.log('  revelada no fim:', chat.ultimaEhRevelada ? 'sim' : 'NÃO');
        console.log('  abre no fim    :', chat.noFim ? 'sim' : 'NÃO');
        console.log('  apagadas       :', chat.apagadas);
        console.log('  bolhas vazias  :', chat.colapsadas);
        console.log('  diálogo        :\n' + chat.falas.map((f, i) => `     ${i + 1}. ${f}`).join('\n'));
        await page.screenshot({ path: path.join(SHOTS, '05-prod-chat.png') });

        // Unlock → CTA
        await page.click('.chatlock .btn', { force: true });
        await page.waitForURL('**/cta.html*', { timeout: 20000 });
        await page.waitForTimeout(3000);
        const cfgOk = await page.evaluate(() => fetch('/api/tinder/config').then((r) => r.json()).then((j) => j.checkout_configured).catch(() => null));
        console.log('cta             : ok · checkout_configured =', cfgOk);
        await page.screenshot({ path: path.join(SHOTS, '06-prod-cta.png') });
    }

    console.log('\nerros de js     :', erros.length ? [...new Set(erros)].slice(0, 10) : 'nenhum');
    console.log('screenshots     :', SHOTS);
    await browser.close();
})();
