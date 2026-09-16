/**
 * Screenshot rápido só da tela de conversa do funil Tinder.
 * O _tinder-e2e.js leva ~40s por causa das interrupções roteirizadas; pra
 * ajustar o visual do chat isso é caro. Aqui é o caminho curto: sobe o
 * estático, stuba as APIs, abre a primeira conversa e fotografa.
 *
 *   node _scripts/_tinder-chat-shot.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', 'public');
const SHOTS = path.join(os.tmpdir(), 'tinder-shots');
const PORT = 4601;
const BASE = `http://127.0.0.1:${PORT}/tinder-spy/en`;

const MIME = {
    '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
    '.svg': 'image/svg+xml', '.json': 'application/json',
};

const PX = 'data:image/svg+xml;base64,' + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#c2415a"/></svg>'
).toString('base64');

function servidor() {
    return new Promise((resolve) => {
        const s = http.createServer((req, res) => {
            const full = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
            if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
                res.writeHead(404); return res.end('nao encontrado');
            }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
            fs.createReadStream(full).pipe(res);
        });
        s.listen(PORT, '127.0.0.1', () => resolve(s));
    });
}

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
        json: { data: { items: Array.from({ length: 6 }, () => ({ media_type: 1, image_versions2: { candidates: [{ url: PX }] } })) } },
    }));
    await page.route('**/api/insta/following*', (r) => r.fulfill({ json: { data: { items: [] } } }));
}

(async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    const srv = await servidor();
    const browser = await chromium.launch();
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    });
    const page = await ctx.newPage();
    await stub(page);
    // O chat fica atrás do gate de e-mail: planta o estado e o alvo.
    await page.goto(BASE + '/profile.html?ig=jdoe');
    await page.waitForTimeout(500);
    await page.evaluate(() => {
        localStorage.setItem('tinder_lead_captured', '1');
        localStorage.setItem('tinder_target_gender', JSON.stringify('male'));
    });

    // Duas conversas: a primeira (com a amostra grátis) e outra qualquer, pra
    // conferir que arcos diferentes não caem no mesmo diálogo.
    for (const [idx, nome] of [[0, 'chat-1-revelada'], [3, 'chat-2-outra']]) {
        await page.goto(BASE + '/chat.html?ig=jdoe&m=' + idx);
        await page.waitForSelector('#chatBody .bub', { timeout: 15000 });
        await page.waitForTimeout(700);
        await page.screenshot({ path: path.join(SHOTS, nome + '.png') });
        const txt = await page.evaluate(() => ({
            nome: document.getElementById('chatName').textContent,
            stamps: [...document.querySelectorAll('#chatBody .tstamp')].map((e) => e.textContent.trim().slice(0, 5)).join(' '),
            falas: [...document.querySelectorAll('#chatBody .bub')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()),
        }));
        console.log(`\n── ${nome} · ${txt.nome}`);
        console.log('   horários:', txt.stamps);
        txt.falas.forEach((f, i) => console.log(`   ${String(i + 1).padStart(2)}. ${f}`));
    }

    await browser.close();
    srv.close();
    console.log('\nscreenshots:', SHOTS);
})();
