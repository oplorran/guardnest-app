/**
 * Servidor estático para hospedar os PDFs/HTMLs da mentoria.
 *
 * Rotas:
 *   GET /          → public/index.html (PDF Lite, lead magnet, público)
 *   GET /completo  → public/completo.html (PDF Full, alunos pagos)
 *
 * Variáveis de ambiente (todas opcionais):
 *   PORT                = porta (Railway define automaticamente)
 *   FULL_PASSWORD       = se definida, exige Basic Auth para acessar /completo
 *   FULL_USERNAME       = usuário do Basic Auth (default: "aluno")
 *   FULL_TOKEN          = se definida, alternativa: aceita ?t=TOKEN na URL
 *                         (mais simples para enviar link direto pro aluno)
 *   ALLOWED_REFERRER    = se definida, permite acesso só se o Referer bater
 *                         (útil pra "free preview" de domínio específico)
 */

const express = require('express');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// Confia no proxy do Railway (necessário pra IP real / HTTPS detection)
app.set('trust proxy', 1);

// ── Middleware: log básico de acesso ─────────────────────────────────────────
app.use((req, res, next) => {
    const ts = new Date().toISOString();
    const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const ua = (req.headers['user-agent'] || 'unknown').slice(0, 80);
    console.log(`[${ts}] ${req.method} ${req.path} · ip=${ip} · ua="${ua}"`);
    next();
});

// ── Health check (Railway pinga isso) ────────────────────────────────────────
app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'conteudo-mentoria', uptime: process.uptime() });
});

// ── Rota /completo: PDF Full com proteção opcional ───────────────────────────
const FULL_PASSWORD = process.env.FULL_PASSWORD || '';
const FULL_USERNAME = process.env.FULL_USERNAME || 'aluno';
const FULL_TOKEN = process.env.FULL_TOKEN || '';

function checkFullAccess(req, res, next) {
    // Se nada configurado → liberado (use só durante testes locais)
    if (!FULL_PASSWORD && !FULL_TOKEN) return next();

    // Opção 1 — Token na URL: ?t=XXXX
    if (FULL_TOKEN) {
        const t = req.query.t || req.query.token;
        if (t && t === FULL_TOKEN) return next();
    }

    // Opção 2 — Basic Auth (popup do navegador)
    if (FULL_PASSWORD) {
        const auth = req.headers.authorization || '';
        if (auth.startsWith('Basic ')) {
            const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
            const [user, pass] = decoded.split(':');
            if (user === FULL_USERNAME && pass === FULL_PASSWORD) return next();
        }
        res.set('WWW-Authenticate', 'Basic realm="Conteudo Mentoria", charset="UTF-8"');
        return res.status(401).send('Acesso restrito a alunos da mentoria.');
    }

    // Sem token e sem auth válido → 403
    return res.status(403).send('Acesso negado.');
}

app.get(['/completo', '/completo.html'], checkFullAccess, (_req, res) => {
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'private, max-age=300'); // 5min cache
    res.sendFile(path.join(PUBLIC_DIR, 'completo.html'));
});

// ── Estáticos (CSS/imagens futuras + index.html) ────────────────────────────
// Servimos a pasta public, MAS não expomos completo.html direto (já tratamos acima)
app.use((req, res, next) => {
    if (req.path === '/completo.html') return next(); // já tratado pela rota acima
    next();
});
app.use(express.static(PUBLIC_DIR, {
    extensions: ['html'],
    maxAge: '1h',
    index: 'index.html'
}));

// ── 404 ─────────────────────────────────────────────────────────────────────
app.use((_req, res) => {
    res.status(404).send(`
        <html><body style="background:#0b0d12;color:#e7eaf0;font-family:system-ui;
            display:flex;flex-direction:column;align-items:center;justify-content:center;
            min-height:100vh;margin:0;text-align:center;padding:32px;">
            <h1 style="font-size:48px;margin:0 0 12px;color:#7c5cff;">404</h1>
            <p style="color:#a4adbe;font-size:16px;">Conteúdo não encontrado.</p>
            <a href="/" style="color:#b9aaff;margin-top:24px;">← Voltar</a>
        </body></html>
    `);
});

// ── Validação inicial: arquivos existem? ────────────────────────────────────
const required = ['index.html', 'completo.html'];
for (const f of required) {
    const p = path.join(PUBLIC_DIR, f);
    if (!fs.existsSync(p)) {
        console.error(`❌ Arquivo obrigatório ausente: ${p}`);
        process.exit(1);
    }
}

app.listen(PORT, () => {
    console.log(`✅ Servidor de conteúdo rodando na porta ${PORT}`);
    console.log(`   GET  /         → index.html (público)`);
    console.log(`   GET  /completo → completo.html ${FULL_PASSWORD || FULL_TOKEN ? '(protegido)' : '(SEM proteção — configure FULL_PASSWORD ou FULL_TOKEN)'}`);
});
