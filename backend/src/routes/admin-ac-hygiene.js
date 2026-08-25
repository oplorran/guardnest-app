/**
 * Higiene de contatos do ActiveCampaign.
 *
 * Problema: o disparo frio inscreve o contato numa lista ativa para usar
 * `campaign_send` e nem sempre remove depois. O AC cobra por "contato ativo"
 * (contato que está em ao menos uma lista), então listas de recuperação
 * (Abandonos/Carrinho, Canceladas) foram acumulando milhares e estouraram o
 * teto do plano (28k/15k) — pausando TODO o marketing.
 *
 * Ferramenta:
 *  - Auditoria (dry-run): lista todas as listas com contagem + classe
 *    (recuperação / comprador / outra), sem alterar nada.
 *  - Varredor (background): esvazia (unsubscribe em massa) só as listas de
 *    recuperação e, opcionalmente, deleta os contatos órfãos (não-compradores).
 *    Reaproveita as funções buyer-safe do serviço AC.
 */

const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware');
const { AC_API_URL, AC_API_KEY } = require('../config');
const ac = require('../services/activecampaign');

function isACConfigured() {
    return !!(AC_API_URL && AC_API_KEY);
}

async function acGet(endpoint) {
    const url = `${AC_API_URL}/api/3/${endpoint}`;
    const r = await fetch(url, {
        headers: { 'Api-Token': AC_API_KEY, 'Accept': 'application/json' },
    });
    if (!r.ok) return null;
    return await r.json();
}

// Classificação por nome da lista.
// COMPRADOR (nunca varrer): comprou spy/gram, buyer.
// RECUPERAÇÃO (frio, seguro esvaziar): abandonos/carrinho, canceladas,
//   checkout abandon, sale cancelled.
const BUYER_RE = /\b(comprou|comprar|buyer|clientes?)\b/i;
const RECOVERY_RE = /(abandon|carrinho|cancelad|checkout|sale[\s_-]*cancel|recover)/i;

function classify(name) {
    const n = String(name || '');
    if (BUYER_RE.test(n)) return 'buyer';
    if (RECOVERY_RE.test(n)) return 'recovery';
    return 'other';
}

async function fetchAllLists() {
    const all = [];
    let offset = 0;
    while (true) {
        const data = await acGet(`lists?limit=100&offset=${offset}`);
        const lists = data?.lists || [];
        if (lists.length === 0) break;
        all.push(...lists);
        if (lists.length < 100) break;
        offset += 100;
        if (offset > 5000) break; // trava de segurança
    }
    return all;
}

// Roda `fn` sobre `items` com no máximo `concurrency` chamadas simultâneas.
// O objeto de /api/3/lists NÃO traz contagem de assinantes, então a contagem
// real de cada lista precisa de 1 request por lista (contactLists filtrado por
// status=1). Limitamos a concorrência pra não estourar o rate limit do AC.
async function mapLimit(items, concurrency, fn) {
    const out = new Array(items.length);
    let i = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (i < items.length) {
            const idx = i++;
            out[idx] = await fn(items[idx], idx);
        }
    });
    await Promise.all(workers);
    return out;
}

// ==================== AUDITORIA (dry-run) ====================
router.get('/api/admin/ac/hygiene/audit', authenticateToken, async (req, res) => {
    try {
        if (!isACConfigured()) return res.status(400).json({ error: 'AC não configurado' });

        const [usage, lists] = await Promise.all([
            ac.getUsageSnapshot().catch(() => null),
            fetchAllLists(),
        ]);

        // Detecta duplicatas por nome normalizado.
        const seen = {};
        for (const l of lists) {
            const key = String(l.name || '').trim().toLowerCase();
            seen[key] = (seen[key] || 0) + 1;
        }

        // /api/3/lists não traz contagem — buscamos o total ATIVO (status=1) de
        // cada lista via countSubscribedOnList (1 request/lista, concorrência 5).
        const counts = await mapLimit(lists, 5, async (l) => {
            try { return await ac.countSubscribedOnList(l.id); } catch { return 0; }
        });

        const enriched = lists.map((l, idx) => {
            const name = l.name || '';
            const klass = classify(name);
            const subscribers = parseInt(counts[idx] || 0, 10);
            return {
                id: l.id,
                name,
                subscribers,
                klass,
                duplicate: seen[String(name).trim().toLowerCase()] > 1,
                created: l.cdate,
            };
        }).sort((a, b) => b.subscribers - a.subscribers);

        const recovery = enriched.filter((l) => l.klass === 'recovery');
        const recoveryTotal = recovery.reduce((s, l) => s + l.subscribers, 0);
        const buyerTotal = enriched.filter((l) => l.klass === 'buyer').reduce((s, l) => s + l.subscribers, 0);

        res.json({
            usage,
            totalLists: enriched.length,
            recoveryNames: recovery.map((l) => l.name),
            recoveryTotal,
            buyerTotal,
            lists: enriched,
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ==================== VARREDOR (background) ====================
let sweep = null; // { running, phase, ... }

function sweepSnapshot() {
    if (!sweep) return { running: false, started: false };
    const { cancel, ...pub } = sweep;
    return { ...pub, started: true };
}

async function runSweep(listNames, deleteOrphans) {
    sweep = {
        running: true,
        phase: 'unsub',
        startedAt: new Date().toISOString(),
        listNames,
        deleteOrphans,
        unsubTotal: 0,
        delTotal: 0,
        rounds: 0,
        lastMsg: 'iniciando…',
        error: null,
        done: false,
        cancel: false,
        usageStart: null,
        usageNow: null,
    };
    try {
        sweep.usageStart = await ac.getUsageSnapshot().catch(() => null);

        // Fase 1 — unsubscribe em massa (libera "contato ativo" = resolve o teto).
        // Drena 100%: só para quando uma rodada NÃO dessubscreve ninguém (n===0).
        // Antes parávamos em n<500, o que interrompia cedo se o rate-limit fizesse
        // uma rodada render menos que o lote — deixando listas cheias pela metade.
        let emptyRounds = 0;
        while (!sweep.cancel) {
            const r = await ac.unsubscribeStaleFromLists({
                listNames, max: 500, olderThanDays: null, dryRun: false,
            });
            const n = r.totalUnsubscribed || 0;
            sweep.unsubTotal += n;
            sweep.rounds++;
            sweep.lastMsg = `unsubscribe: ${sweep.unsubTotal} removidos de lista`;
            sweep.usageNow = await ac.getUsageSnapshot().catch(() => sweep.usageNow);
            if (n === 0) {
                // Duas rodadas seguidas sem ação = drenou de verdade (a 2ª evita
                // parada por falha transitória de rate-limit numa única rodada).
                if (++emptyRounds >= 2) break;
            } else {
                emptyRounds = 0;
            }
            if (sweep.rounds > 400) break; // trava de segurança
        }

        // Fase 2 — delete dos órfãos não-compradores (libera "total contacts").
        if (deleteOrphans && !sweep.cancel) {
            sweep.phase = 'delete';
            while (!sweep.cancel) {
                const r = await ac.deleteStaleFromLists({
                    listNames, max: 300, olderThanDays: null, dryRun: false,
                });
                const n = r.totalDeleted || 0;
                sweep.delTotal += n;
                sweep.rounds++;
                sweep.lastMsg = `delete: ${sweep.delTotal} contatos removidos da conta`;
                sweep.usageNow = await ac.getUsageSnapshot().catch(() => sweep.usageNow);
                if (n < 300) break; // drenou (ou cota de delete esgotada)
            }
        }

        sweep.phase = sweep.cancel ? 'cancelled' : 'done';
        sweep.lastMsg = sweep.cancel ? 'cancelado' : 'concluído';
    } catch (e) {
        sweep.error = e.message;
        sweep.phase = 'error';
        sweep.lastMsg = `erro: ${e.message}`;
    } finally {
        sweep.running = false;
        sweep.done = true;
    }
}

router.post('/api/admin/ac/hygiene/sweep/start', authenticateToken, async (req, res) => {
    try {
        if (!isACConfigured()) return res.status(400).json({ error: 'AC não configurado' });
        if (sweep && sweep.running) return res.status(409).json({ error: 'varredura já em andamento', status: sweepSnapshot() });

        let { listNames, deleteOrphans } = req.body || {};
        // Se não vier lista explícita, resolve as de recuperação via auditoria.
        if (!Array.isArray(listNames) || listNames.length === 0) {
            const lists = await fetchAllLists();
            listNames = lists.filter((l) => classify(l.name) === 'recovery').map((l) => l.name);
        }
        // Trava dura: NUNCA varrer lista de comprador, mesmo se enviada.
        listNames = listNames.filter((n) => classify(n) !== 'buyer');
        if (listNames.length === 0) return res.status(400).json({ error: 'nenhuma lista de recuperação para varrer' });

        runSweep(listNames, deleteOrphans !== false); // default: deleta órfãos
        res.json({ started: true, listNames, count: listNames.length, deleteOrphans: deleteOrphans !== false });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/api/admin/ac/hygiene/sweep/status', authenticateToken, (req, res) => {
    res.json(sweepSnapshot());
});

router.post('/api/admin/ac/hygiene/sweep/cancel', authenticateToken, (req, res) => {
    if (sweep && sweep.running) { sweep.cancel = true; return res.json({ cancelling: true }); }
    res.json({ cancelling: false, status: sweepSnapshot() });
});

module.exports = router;
