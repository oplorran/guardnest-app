/**
 * Confere o funil Tinder EM PRODUÇÃO com um acesso realista de celular.
 * Passa o token do cloaker quando disponível:
 *   node _scripts/_tinder-prod.js <CLOAKING_BYPASS_TOKEN>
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
    const temNovo = await page.evaluate(() => !!document.querySelector('#hero #ig'));
    console.log('título servido :', titulo);
    console.log('cloaker         :', temNovo ? 'PASSOU — página real' : 'BLOQUEOU — página white');
    await page.screenshot({ path: path.join(SHOTS, '01-prod-hero.png') });

    if (temNovo) {
        const semTelefone = !(await page.isVisible('#phone'));
        const h1 = (await page.textContent('h1')).replace(/\s+/g, ' ').trim();
        console.log('headline        :', h1);
        console.log('telefone na entrada:', semTelefone ? 'ausente (ok)' : 'PRESENTE (errado)');

        await page.fill('#hero #ig', 'oplorran');
        await page.click('#findBtn');
        await page.waitForSelector('#confirm', { state: 'visible', timeout: 40000 });
        await page.waitForTimeout(4000);
        console.log('alvo resolvido  :', (await page.textContent('#cName')).trim());
        console.log('chip            :', (await page.textContent('#foundChip')).trim());
        console.log('waBoost visível :', await page.isVisible('#waBoost'));
        await page.screenshot({ path: path.join(SHOTS, '02-prod-confirmacao.png') });

        await page.click('button:has-text("open their Tinder")');
        await page.waitForSelector('#quiz', { state: 'visible', timeout: 15000 });
        console.log('quiz pós-confirmação: ok');
        await page.screenshot({ path: path.join(SHOTS, '03-prod-quiz.png') });

        await page.click('.opt[data-q="goal"][data-v="all"]');
        await page.waitForTimeout(500);
        await page.click('.opt[data-q="who"][data-v="partner"]');
        await page.waitForTimeout(500);
        await page.click('.opt[data-q="gender"][data-v="female"]');
        await page.waitForURL('**/analyzing.html*', { timeout: 20000 });
        console.log('analyzing       : ok');

        // Vai direto ao app (o analyzing leva 36s)
        await page.goto(url('/app.html') + '&ig=oplorran', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#deckWrap .swcard', { timeout: 40000 });
        await page.waitForTimeout(2500);
        const prazo = await page.evaluate(() => !!localStorage.getItem('tinder_app_deadline'));
        const widgets = await page.evaluate(() => typeof window.TinderWidgets === 'object');
        console.log('prazo invisível :', prazo ? 'armado' : 'NÃO armado');
        console.log('widgets no app  :', widgets ? 'carregados' : 'AUSENTES');
        await page.screenshot({ path: path.join(SHOTS, '04-prod-app.png') });

        await page.waitForSelector('#appNotif.show', { timeout: 40000 }).catch(() => {});
        const notif = await page.isVisible('#appNotif.show');
        console.log('interrupção     :', notif ? 'chegou' : 'não chegou em 40s');
        if (notif) await page.screenshot({ path: path.join(SHOTS, '05-prod-notificacao.png') });
    }

    console.log('\nerros de js     :', erros.length ? [...new Set(erros)].slice(0, 10) : 'nenhum');
    console.log('screenshots     :', SHOTS);
    await browser.close();
})();
