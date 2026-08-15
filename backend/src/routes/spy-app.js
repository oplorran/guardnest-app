/**
 * Spy App — app de creditos pos-compra (estilo Stalkeia) plugado no funil.
 *
 * Fluxo: cliente cria conta (email+senha), ganha creditos de boas-vindas, gasta
 * creditos em "servicos" (investigacoes simuladas) e recarrega via PerfectPay.
 *
 * Servicos sao SIMULADOS: rodar consome credito e devolve um teaser que empurra
 * recarga ("gastar credito pra vender mais credito").
 *
 * Auth: JWT proprio de cliente final (role 'app_user'), separado do admin.
 */
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const pool = require('../database');

// ==================== CONFIG (facil de ajustar) ====================
const WELCOME_CREDITS = parseInt(process.env.APP_WELCOME_CREDITS || '200', 10);
const CURRENCY = process.env.APP_CURRENCY || 'BRL';
const TOKEN_TTL = process.env.APP_TOKEN_TTL || '30d';

// Servicos disponiveis no dashboard. cost = creditos consumidos por execucao.
const SERVICES = [
    { id: 'instagram',   name: 'Instagram',        cost: 80, icon: 'instagram',
      desc: 'Veja fotos curtidas, posts escaninhados e conversas do alvo.' },
    { id: 'whatsapp',    name: 'WhatsApp',         cost: 40, icon: 'whatsapp',
      desc: 'Acesse conversas completas, audios, videos e grupos.' },
    { id: 'facebook',    name: 'Facebook',         cost: 45, icon: 'facebook',
      desc: 'Veja todas as interacoes e toda a conta completa do Messenger.' },
    { id: 'localizacao', name: 'Localizacao',      cost: 60, icon: 'pin',
      desc: 'Rastreie em tempo real e veja locais suspeitos visitados.' },
    { id: 'sms',         name: 'SMS',              cost: 30, icon: 'sms',
      desc: 'Todas as mensagens de texto enviadas e recebidas.' },
    { id: 'chamadas',    name: 'Chamadas',         cost: 25, icon: 'call',
      desc: 'Registro completo de ligacoes com duracao e horarios.' },
    { id: 'camera',      name: 'Camera',           cost: 55, icon: 'camera',
      desc: 'Acesse fotos e videos da galeria, incluindo arquivos deletados.' },
    { id: 'redes',       name: 'Outras Redes',     cost: 70, icon: 'network',
      desc: 'Busca completa em todas as redes sociais (incluindo ativas em sigilo).' }
];
const SERVICE_BY_ID = Object.fromEntries(SERVICES.map(s => [s.id, s]));

// ---- Relatorio em camadas (drip): cada item do relatorio custa credito ----
// Modo agressivo: itens caros + muitos itens + aceleracao paga da fila lenta.
const ITEM_TYPES = {
    conversa: { label: 'Conversa privada', cost: 45, icon: 'chat' },
    foto:     { label: 'Foto / mídia',     cost: 30, icon: 'photo' },
    video:    { label: 'Vídeo',            cost: 35, icon: 'video' },
    audio:    { label: 'Áudio',            cost: 25, icon: 'audio' },
    local:    { label: 'Localização',      cost: 55, icon: 'pin' },
    ligacao:  { label: 'Ligação',          cost: 30, icon: 'call' },
    mensagem: { label: 'Mensagem',         cost: 20, icon: 'sms' },
    perfil:   { label: 'Perfil oculto',    cost: 40, icon: 'network' },
    grupo:    { label: 'Grupo secreto',    cost: 30, icon: 'chat' }
};
const SERVICE_ITEM_POOL = {
    instagram:   ['conversa', 'conversa', 'foto', 'foto', 'video', 'local', 'perfil'],
    whatsapp:    ['conversa', 'conversa', 'audio', 'audio', 'foto', 'video', 'grupo', 'local'],
    facebook:    ['conversa', 'perfil', 'foto', 'local', 'grupo'],
    localizacao: ['local', 'local', 'local', 'foto'],
    sms:         ['mensagem', 'mensagem', 'mensagem', 'conversa'],
    chamadas:    ['ligacao', 'ligacao', 'ligacao', 'audio'],
    camera:      ['foto', 'foto', 'video', 'video', 'foto'],
    redes:       ['perfil', 'perfil', 'conversa', 'foto']
};
// Multiplicador do custo de aceleracao sobre o custo do servico (tunavel via env).
const ACCEL_MULT = parseFloat(process.env.APP_ACCEL_MULT || '1');

const rnd = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rnd(arr.length)];

function accelCost(svc) { return Math.max(30, Math.round(svc.cost * ACCEL_MULT)); }

function genItems(serviceId, count) {
    const poolArr = SERVICE_ITEM_POOL[serviceId] || ['conversa', 'foto', 'mensagem'];
    const items = [];
    for (let i = 0; i < count; i++) {
        const type = pick(poolArr);
        const t = ITEM_TYPES[type];
        items.push({ id: 'it' + i, type: type, label: t.label, cost: t.cost, icon: t.icon, unlocked: false, content: null });
    }
    return items;
}

// Preview simulado gerado ao desbloquear um item.
function revealContent(type, target) {
    const t = String(target || 'o alvo');
    switch (type) {
        case 'conversa': return '"' + pick(['não conta pra ninguém 🤫', 'tô com saudade 😍', 'apaga essa conversa depois', 'amanhã no mesmo lugar?', 'foi incrível ontem 🔥']) + '" · ' + (4 + rnd(28)) + ' mensagens';
        case 'foto':     return 'Imagem recuperada · enviada há ' + (1 + rnd(23)) + 'h · ' + pick(['álbum privado', 'mídia temporária', 'foto apagada']);
        case 'video':    return 'Vídeo ' + (5 + rnd(90)) + 's · ' + pick(['visualização única', 'mídia apagada', 'álbum oculto']);
        case 'audio':    return 'Áudio ' + (3 + rnd(120)) + 's · enviado às ' + (rnd(23)) + 'h' + (10 + rnd(50));
        case 'local':    return pick(['Motel', 'Bar', 'Apartamento', 'Restaurante', 'Hotel']) + ' · a ' + (1 + rnd(30)) + 'km · há ' + (1 + rnd(6)) + ' dias';
        case 'ligacao':  return 'Ligação de ' + (1 + rnd(58)) + 'min · ' + pick(['número não salvo', 'contato oculto', 'chamada de vídeo']);
        case 'mensagem': return '"' + pick(['e aí, tá sozinho(a)?', 'depois te ligo', 'ninguém pode saber']) + '" · ' + (2 + rnd(40)) + ' SMS';
        case 'perfil':   return pick(['Tinder', 'conta secundária', 'perfil oculto']) + ' ativo · último acesso há ' + (1 + rnd(12)) + 'h';
        case 'grupo':    return 'Grupo "' + pick(['🔥🔥🔥', 'só nós', 'sigilo', 'depois apaga']) + '" · ' + (2 + rnd(20)) + ' participantes';
        default:         return 'Registro recuperado';
    }
}

// Pacotes de recarga. url = link PerfectPay (env); code = codigo do produto p/ webhook.
function pkg(id, credits, price, bonus, urlEnv, codeEnv, tag) {
    return {
        id, credits, price, bonus: bonus || 0, tag: tag || null,
        url: process.env[urlEnv] || null,
        code: process.env[codeEnv] || null
    };
}
const PACKAGES = [
    pkg('p1', 100,   29.90, 0,    'APP_RECHARGE_URL_P1', 'APP_RECHARGE_CODE_P1', null),
    pkg('p2', 600,   79.90, 100,  'APP_RECHARGE_URL_P2', 'APP_RECHARGE_CODE_P2', null),
    pkg('p3', 1500,  149.90, 300, 'APP_RECHARGE_URL_P3', 'APP_RECHARGE_CODE_P3', 'mais_vendido'),
    pkg('p4', 5000,  299.90, 1000,'APP_RECHARGE_URL_P4', 'APP_RECHARGE_CODE_P4', null),
    pkg('p5', 10000, 499.90, 5000,'APP_RECHARGE_URL_P5', 'APP_RECHARGE_CODE_P5', 'melhor_custo')
];
const PACKAGE_BY_ID = Object.fromEntries(PACKAGES.map(p => [p.id, p]));
const PACKAGE_BY_CODE = Object.fromEntries(PACKAGES.filter(p => p.code).map(p => [p.code, p]));

// Enquanto os produtos PerfectPay de recarga nao existem, simula o credito
// (permite testar o loop inteiro). Desligar em prod setando APP_RECHARGE_SIMULATE=0.
const RECHARGE_SIMULATE = process.env.APP_RECHARGE_SIMULATE !== '0';

// ==================== HELPERS ====================
const q = (...a) => pool.queryRetry(...a);
const normEmail = (v) => String(v || '').trim().toLowerCase();

function signToken(user) {
    return jwt.sign(
        { appUserId: user.id, email: user.email, role: 'app_user' },
        process.env.JWT_SECRET,
        { expiresIn: TOKEN_TTL }
    );
}

function publicUser(u) {
    return {
        id: u.id, email: u.email, name: u.full_name || '', credits: u.credits,
        language: u.language, city: u.city || null
    };
}

// Middleware: exige cliente logado. Carrega req.appUser fresco do banco.
async function requireAppUser(req, res, next) {
    try {
        const h = req.headers['authorization'] || '';
        const token = h.startsWith('Bearer ') ? h.slice(7) : null;
        if (!token) return res.status(401).json({ error: 'auth_required' });
        let payload;
        try { payload = jwt.verify(token, process.env.JWT_SECRET); }
        catch { return res.status(401).json({ error: 'invalid_token' }); }
        if (payload.role !== 'app_user' || !payload.appUserId) {
            return res.status(401).json({ error: 'invalid_token' });
        }
        const r = await q('SELECT * FROM app_users WHERE id = $1', [payload.appUserId]);
        if (!r.rows.length) return res.status(401).json({ error: 'user_not_found' });
        req.appUser = r.rows[0];
        next();
    } catch (e) {
        console.error('[spy-app] auth error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
}

// Puxa dados da compra (codigo da transacao PerfectPay + telefone) da tabela
// transactions pelo email e anexa ao app_user — habilita recarga pre-preenchida/1-clique.
async function attachPurchaseData(userId, email) {
    try {
        const r = await q(
            `SELECT transaction_id, phone FROM transactions
              WHERE LOWER(email) = $1
                AND (status IS NULL OR status NOT IN ('refunded','chargeback','cancelled'))
              ORDER BY created_at DESC LIMIT 1`,
            [normEmail(email)]
        );
        if (!r.rows.length) return;
        const t = r.rows[0];
        await q(
            `UPDATE app_users
                SET pp_sale_code = COALESCE(pp_sale_code, $1),
                    phone = COALESCE(phone, $2),
                    updated_at = NOW()
              WHERE id = $3`,
            [t.transaction_id || null, t.phone || null, userId]
        );
    } catch (e) { /* non-blocking */ }
}

// Credita/debita de forma atomica e grava no ledger. Retorna novo saldo.
async function applyCredits(userId, delta, reason, extra = {}) {
    // Debito: so aplica se houver saldo suficiente (evita saldo negativo).
    const sql = delta < 0
        ? `UPDATE app_users SET credits = credits + $1, updated_at = NOW()
             WHERE id = $2 AND credits + $1 >= 0 RETURNING credits`
        : `UPDATE app_users SET credits = credits + $1, updated_at = NOW()
             WHERE id = $2 RETURNING credits`;
    const r = await q(sql, [delta, userId]);
    if (!r.rows.length) return null; // saldo insuficiente
    const balance = r.rows[0].credits;
    await q(
        `INSERT INTO app_credit_ledger (user_id, delta, balance_after, reason, service, ref)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [userId, delta, balance, reason, extra.service || null, extra.ref || null]
    );
    return balance;
}

// ==================== RATE LIMITERS ====================
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, message: { error: 'rate_limited' } });
const actionLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, message: { error: 'rate_limited' } });

// ==================== PUBLIC CONFIG ====================
router.get('/config', (req, res) => {
    res.json({
        welcomeCredits: WELCOME_CREDITS,
        currency: CURRENCY,
        services: SERVICES.map(({ id, name, cost, icon, desc }) => ({ id, name, cost, icon, desc })),
        packages: PACKAGES.map(({ id, credits, price, bonus, tag }) => ({ id, credits, price, bonus, tag }))
    });
});

// ==================== AUTH ====================
router.post('/register', authLimiter, async (req, res) => {
    try {
        const email = normEmail(req.body.email);
        const name = String(req.body.name || req.body.fullName || '').trim().slice(0, 200);
        const password = String(req.body.password || '');
        const language = String(req.body.language || 'pt').slice(0, 10);
        const city = req.body.city ? String(req.body.city).slice(0, 120) : null;
        const phone = req.body.phone ? String(req.body.phone).replace(/\D/g, '').slice(0, 20) : null;
        const source = String(req.body.source || 'insta-pt').slice(0, 60);
        if (!email || !email.includes('@')) return res.status(400).json({ error: 'invalid_email' });
        if (password.length < 6) return res.status(400).json({ error: 'weak_password' });

        const existing = await q('SELECT id FROM app_users WHERE LOWER(email) = $1', [email]);
        if (existing.rows.length) return res.status(409).json({ error: 'email_taken' });

        const hash = await bcrypt.hash(password, 10);
        const ip = (req.headers['x-forwarded-for'] || req.ip || '').toString().split(',')[0].trim();
        const ins = await q(
            `INSERT INTO app_users (email, full_name, password_hash, credits, language, city, phone, source, ip_address, last_login_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, NOW()) RETURNING *`,
            [email, name, hash, WELCOME_CREDITS, language, city, phone, source, ip]
        );
        const user = ins.rows[0];
        if (WELCOME_CREDITS > 0) {
            await q(
                `INSERT INTO app_credit_ledger (user_id, delta, balance_after, reason)
                 VALUES ($1,$2,$3,'welcome')`,
                [user.id, WELCOME_CREDITS, WELCOME_CREDITS]
            );
        }
        await attachPurchaseData(user.id, email);
        res.json({ token: signToken(user), user: publicUser(user) });
    } catch (e) {
        console.error('[spy-app] register error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
});

router.post('/login', authLimiter, async (req, res) => {
    try {
        const email = normEmail(req.body.email);
        const password = String(req.body.password || '');
        if (!email || !password) return res.status(400).json({ error: 'missing_fields' });
        const r = await q('SELECT * FROM app_users WHERE LOWER(email) = $1', [email]);
        if (!r.rows.length) return res.status(401).json({ error: 'invalid_credentials' });
        const user = r.rows[0];
        const ok = await bcrypt.compare(password, user.password_hash);
        if (!ok) return res.status(401).json({ error: 'invalid_credentials' });
        await q('UPDATE app_users SET last_login_at = NOW() WHERE id = $1', [user.id]);
        attachPurchaseData(user.id, email); // best-effort, nao bloqueia login
        res.json({ token: signToken(user), user: publicUser(user) });
    } catch (e) {
        console.error('[spy-app] login error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
});

// ==================== ME / BALANCE ====================
router.get('/me', requireAppUser, (req, res) => {
    res.json({ user: publicUser(req.appUser) });
});

router.get('/ledger', requireAppUser, async (req, res) => {
    const r = await q(
        `SELECT delta, balance_after, reason, service, created_at
           FROM app_credit_ledger WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [req.appUser.id]
    );
    res.json({ entries: r.rows });
});

router.get('/history', requireAppUser, async (req, res) => {
    const r = await q(
        `SELECT service, target, cost, status, created_at
           FROM app_service_runs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [req.appUser.id]
    );
    res.json({ runs: r.rows });
});

// Serializa um item para o cliente (esconde conteudo se ainda bloqueado).
function publicItem(it) {
    return { id: it.id, label: it.label, cost: it.cost, icon: it.icon, unlocked: !!it.unlocked, content: it.unlocked ? it.content : null };
}
function runSummary(run) {
    const d = run.details || {};
    const items = d.items || [];
    const lockedItems = items.filter(i => !i.unlocked);
    return {
        runId: run.id,
        service: run.service,
        target: run.target,
        status: run.status, // processing | ready
        queuePos: d.queuePos || 0,
        etaMinutes: d.etaMinutes || 0,
        accelerated: !!d.accelerated,
        accelerateCost: d.accelerateCost || 0,
        found: items.length,
        locked: lockedItems.length,
        unlockAllCost: lockedItems.reduce((s, i) => s + i.cost, 0),
        items: run.status === 'ready' ? items.map(publicItem) : []
    };
}
async function loadRun(userId, runId) {
    const r = await q('SELECT * FROM app_service_runs WHERE id = $1 AND user_id = $2', [runId, userId]);
    return r.rows[0] || null;
}

// ==================== RUN: inicia analise (fila lenta) ====================
router.post('/run', actionLimiter, requireAppUser, async (req, res) => {
    try {
        const svc = SERVICE_BY_ID[String(req.body.serviceId || '')];
        if (!svc) return res.status(400).json({ error: 'invalid_service' });
        const target = String(req.body.target || '').trim().slice(0, 255) || null;

        const balance = await applyCredits(req.appUser.id, -svc.cost, 'spend', { service: svc.id });
        if (balance === null) {
            return res.status(402).json({ error: 'insufficient_credits', required: svc.cost, credits: req.appUser.credits });
        }
        const found = 6 + rnd(9); // muitos registros (agressivo)
        const details = {
            queuePos: 20 + rnd(70),
            etaMinutes: 90 + rnd(150),
            accelerateCost: accelCost(svc),
            accelerated: false,
            items: genItems(svc.id, found)
        };
        const run = await q(
            `INSERT INTO app_service_runs (user_id, service, target, cost, status, details)
             VALUES ($1,$2,$3,$4,'processing',$5) RETURNING *`,
            [req.appUser.id, svc.id, target, svc.cost, JSON.stringify(details)]
        );
        res.json({ credits: balance, run: runSummary(run.rows[0]) });
    } catch (e) {
        console.error('[spy-app] run error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
});

// ==================== ACCELERATE: pula a fila lenta pagando ====================
router.post('/accelerate', actionLimiter, requireAppUser, async (req, res) => {
    try {
        const run = await loadRun(req.appUser.id, parseInt(req.body.runId, 10));
        if (!run) return res.status(404).json({ error: 'run_not_found' });
        const d = run.details || {};
        if (run.status === 'ready' || d.accelerated) {
            return res.json({ credits: req.appUser.credits, run: runSummary(run) });
        }
        const cost = d.accelerateCost || accelCost(SERVICE_BY_ID[run.service] || { cost: 60 });
        const balance = await applyCredits(req.appUser.id, -cost, 'spend', { service: run.service, ref: 'accelerate:' + run.id });
        if (balance === null) {
            return res.status(402).json({ error: 'insufficient_credits', required: cost, credits: req.appUser.credits });
        }
        d.accelerated = true; d.queuePos = 0; d.etaMinutes = 0;
        const upd = await q(
            `UPDATE app_service_runs SET status = 'ready', details = $1 WHERE id = $2 RETURNING *`,
            [JSON.stringify(d), run.id]
        );
        res.json({ credits: balance, run: runSummary(upd.rows[0]) });
    } catch (e) {
        console.error('[spy-app] accelerate error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
});

// ==================== UNLOCK: desbloqueio por item (drip) ====================
router.post('/unlock', actionLimiter, requireAppUser, async (req, res) => {
    try {
        const run = await loadRun(req.appUser.id, parseInt(req.body.runId, 10));
        if (!run) return res.status(404).json({ error: 'run_not_found' });
        if (run.status !== 'ready') return res.status(409).json({ error: 'not_ready' });
        const d = run.details || {};
        const items = d.items || [];
        const wantAll = !!req.body.all;
        const targets = wantAll ? items.filter(i => !i.unlocked)
                                : items.filter(i => i.id === String(req.body.itemId) && !i.unlocked);
        if (!targets.length) return res.status(400).json({ error: 'nothing_to_unlock' });
        const totalCost = targets.reduce((s, i) => s + i.cost, 0);

        const balance = await applyCredits(req.appUser.id, -totalCost, 'spend', { service: run.service, ref: 'unlock:' + run.id + ':' + (wantAll ? 'all' : req.body.itemId) });
        if (balance === null) {
            return res.status(402).json({ error: 'insufficient_credits', required: totalCost, credits: req.appUser.credits });
        }
        targets.forEach(function (it) { it.unlocked = true; it.content = revealContent(it.type, run.target); });
        const upd = await q(`UPDATE app_service_runs SET details = $1 WHERE id = $2 RETURNING *`, [JSON.stringify(d), run.id]);
        res.json({ credits: balance, run: runSummary(upd.rows[0]) });
    } catch (e) {
        console.error('[spy-app] unlock error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
});

// Estado atual de uma execucao (retomar).
router.get('/run/:id', requireAppUser, async (req, res) => {
    const run = await loadRun(req.appUser.id, parseInt(req.params.id, 10));
    if (!run) return res.status(404).json({ error: 'run_not_found' });
    res.json({ run: runSummary(run) });
});

// ==================== RECARGA ====================
router.post('/recharge', actionLimiter, requireAppUser, async (req, res) => {
    try {
        const pack = PACKAGE_BY_ID[String(req.body.packageId || '')];
        if (!pack) return res.status(400).json({ error: 'invalid_package' });
        const total = pack.credits + (pack.bonus || 0);

        // Produto PerfectPay configurado: manda o cliente pro checkout ja pre-preenchido.
        // upsell=true habilita a compra 1-clique (cartao tokenizado da compra original,
        // quando a sessao PerfectPay ainda esta ativa). Pre-fill de name/email/phone
        // deixa "quase 1-clique" mesmo fora da janela de sessao.
        if (pack.url) {
            const u = new URL(pack.url);
            if (!u.searchParams.has('upsell')) u.searchParams.set('upsell', 'true');
            u.searchParams.set('email', req.appUser.email);
            if (req.appUser.full_name) u.searchParams.set('name', req.appUser.full_name);
            if (req.appUser.phone) u.searchParams.set('phone', String(req.appUser.phone).replace(/\D/g, ''));
            // external ref para o webhook casar credito + usuario
            u.searchParams.set('external_reference', `app:${req.appUser.id}:${pack.id}`);
            return res.json({ checkoutUrl: u.toString(), packageId: pack.id });
        }

        // Sem produto configurado: simula o credito (para testar o loop).
        if (RECHARGE_SIMULATE) {
            const ref = `sim:${req.appUser.id}:${pack.id}:${Date.now()}`;
            const balance = await applyCredits(req.appUser.id, total, 'recharge', { service: pack.id, ref });
            return res.json({ simulated: true, credits: balance, added: total, packageId: pack.id });
        }

        return res.status(503).json({ error: 'recharge_unavailable' });
    } catch (e) {
        console.error('[spy-app] recharge error:', e.message);
        res.status(500).json({ error: 'server_error' });
    }
});

/**
 * Credita saldo a partir de uma venda de recarga (chamado pelo webhook PerfectPay).
 * Idempotente via unique index (reason='recharge', ref=transactionId).
 * @returns {Promise<boolean>} true se creditou.
 */
async function creditRechargeFromSale({ email, productCode, transactionId }) {
    try {
        const pack = productCode ? PACKAGE_BY_CODE[productCode] : null;
        if (!pack) return false;
        const mail = normEmail(email);
        if (!mail) return false;
        const ur = await q('SELECT id FROM app_users WHERE LOWER(email) = $1', [mail]);
        if (!ur.rows.length) return false;
        const userId = ur.rows[0].id;
        const total = pack.credits + (pack.bonus || 0);
        const ref = `pp:${transactionId || pack.id + ':' + Date.now()}`;
        try {
            await applyCredits(userId, total, 'recharge', { service: pack.id, ref });
            return true;
        } catch (err) {
            // Violacao de unique index = webhook duplicado; ja creditado.
            if (err.code === '23505') return true;
            throw err;
        }
    } catch (e) {
        console.error('[spy-app] creditRechargeFromSale error:', e.message);
        return false;
    }
}

/**
 * Anexa o codigo da transacao (e telefone) de uma venda PRINCIPAL ao app_user,
 * se ele ja existir. Habilita recarga 1-clique/pre-preenchida. Chamado pelo webhook
 * para vendas que NAO sao recarga. Sempre atualiza (guarda a venda mais recente).
 * @returns {Promise<boolean>}
 */
async function attachSaleToUser({ email, transactionId, phone }) {
    try {
        const mail = normEmail(email);
        if (!mail || !transactionId) return false;
        const r = await q(
            `UPDATE app_users
                SET pp_sale_code = $1, phone = COALESCE(phone, $2), updated_at = NOW()
              WHERE LOWER(email) = $3 RETURNING id`,
            [transactionId, phone || null, mail]
        );
        return r.rows.length > 0;
    } catch (e) {
        console.error('[spy-app] attachSaleToUser error:', e.message);
        return false;
    }
}

module.exports = router;
module.exports.creditRechargeFromSale = creditRechargeFromSale;
module.exports.attachSaleToUser = attachSaleToUser;
module.exports.PACKAGE_BY_CODE = PACKAGE_BY_CODE;
