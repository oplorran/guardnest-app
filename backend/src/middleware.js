/**
 * Authentication middleware, rate limiters, and cache utilities
 */
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

// JWT Authentication middleware
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ error: 'Access token required' });
    }
    
    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) {
            return res.status(401).json({ error: 'Invalid or expired token' });
        }
        req.user = user;
        next();
    });
};

// Admin role check
const requireAdmin = (req, res, next) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Access denied. Admin only.' });
    }
    next();
};

// Rate limiters
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: { error: 'Too many requests, please try again later.' }
});

// Teto por IP exclusivo do /api/whatsapp-check. O apiLimiter geral (100/15min,
// ou 400/h) e frouxo demais aqui porque CADA chamada gasta cota paga na RapidAPI:
// quando a cota estoura, o provedor devolve rate_limited e a foto do alvo deixa de
// aparecer para o cliente real (medido: 44% de foto quando o Rapid responde, 10%
// quando esta barrado).
//
// Medido em 7 dias de whatsapp_check_logs, checagens por IP por hora:
//   usuario real  -> 1 em 85% dos casos, 3 no p99, 7 no p99,9
//   enxame de bot -> mediana 112, pico 363, em rajadas de 1 a 2 horas
// Os bots ficam em datacenter (EC2), repetem o MESMO numero 8 a 15 vezes e nao
// geraram um unico lead. Em 4/set consumiram 79% da cota do dia.
//
// 15 fica ~2x acima do p99,9 do usuario real e corta 89% do trafego de bot.
// Baixar para 10 cortaria 93%, mas ja encostaria em 1,4% das chamadas reais.
const waCheckLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: parseInt(process.env.WA_CHECK_IP_HOURLY_MAX || '15', 10),
    // Mesmo formato que o frontend ja trata quando a resposta nao vem OK, para a
    // pagina degradar para "sem foto" em vez de quebrar.
    message: { registered: true, picture: null, name: null, error: 'rate_limited_ip' },
    standardHeaders: true,
    legacyHeaders: false
});

const leadLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    message: { error: 'Too many submissions, please try again later.' }
});

const adminLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5000,
    message: { error: 'Too many admin requests, please slow down.' },
    standardHeaders: true,
    legacyHeaders: false
});

const bulkLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: { error: 'Too many bulk operations, try again later.' }
});

// In-memory cache
const apiCache = new Map();

function getCached(key, ttlMs) {
    const entry = apiCache.get(key);
    if (entry && (Date.now() - entry.time) < ttlMs) return entry.data;
    return null;
}

function setCache(key, data) {
    apiCache.set(key, { data, time: Date.now() });
    if (apiCache.size > 200) {
        const oldest = [...apiCache.entries()].sort((a, b) => a[1].time - b[1].time);
        for (let i = 0; i < 50; i++) apiCache.delete(oldest[i][0]);
    }
}

function invalidateCache(prefix) {
    for (const key of apiCache.keys()) {
        if (key.startsWith(prefix)) apiCache.delete(key);
    }
}

module.exports = {
    authenticateToken,
    requireAdmin,
    apiLimiter,
    waCheckLimiter,
    leadLimiter,
    adminLimiter,
    bulkLimiter,
    getCached,
    setCache,
    invalidateCache
};
