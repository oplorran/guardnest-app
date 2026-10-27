/**
 * Funnel Analytics System
 * Real-time tracking of user journey through funnel steps
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');
const funnelRegistry = require('../lib/funnel-registry');
const { eventoCanonicoSQL, excluirDuplicatas } = require('../lib/event-alias');
// Presença ao vivo (painel /ao-vivo): memória, alimentada por /p, /event e /heartbeat.
const presence = require('../lib/live-presence');

function clientIpOf(req) {
    return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || '';
}
function presenceCtx(req) {
    return { ip: clientIpOf(req), ua: req.headers['user-agent'] || '', host: req.hostname || '' };
}

const TZ = 'America/Sao_Paulo';
const APPROVED_TX = `lower(status) IN ('approved','paid','completed')`;

// Esta rota tinha a PRÓPRIA cópia da normalização, e ela fundia os page views
// legados com os canônicos (`page_view_phone` -> `phone_view` etc). Só que os
// dois rastreadores da página gravam com chaves de storage diferentes
// (funnelVisitorId x zap_visitor_id): a MESMA pessoa entra duas vezes, com ids
// diferentes. Fundir não recuperava ninguém, dobrava. Medido em 30 dias, o
// passo de entrada mostrava 42.463 pessoas contra 20.999 reais — 102% a mais.
// Agora usa a lib compartilhada: só os eventos de AÇÃO se fundem (populações
// disjuntas) e os page views legados são descartados no WHERE.
const EVENT_ALIAS_SQL = eventoCanonicoSQL();

// Valor monetário das transactions vem como texto — limpa e converte.
const TX_VALUE = `coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)`;

// Conta COMPRADORES, nao linhas de transacao. Cada upsell aceito e uma linha
// propria, entao quem pega o produto de entrada mais tres upsells virava quatro
// "compras" -- por isso o passo final do funil do Insta aparecia com 2.878
// compras contra 1.197 cliques no checkout, uma conversao impossivel de 240%.
// Dos 2.878, so 1.264 eram produto de entrada; o resto era Message Vault, 360
// Tracker, VIP Priority e companhia.
//
// A receita continua somando TODAS as linhas (ali o upsell conta mesmo); o que
// muda e so a contagem de gente. O COALESCE cobre transacao sem e-mail, que
// senao sairia da conta.
const COMPRADORES = `count(DISTINCT COALESCE(lower(email), 'tx_' || id))::int`;

// cache curto por (funil+dias): as queries varrem funnel_events/transactions.
const _ovCache = new Map();
// Eram 15s, o que não servia pra nada: as 7 consultas deste card rodam em fila e
// levam ~36s no total, então o snapshot vencia antes de alguém reaproveitar. Com
// 60s + "velho mas serve" abaixo, o card passa a pintar na hora.
const OV_TTL_MS = 60 * 1000;
// Depois do TTL o snapshot vira "velho, mas serve": entregamos na hora e
// recalculamos atrás. Métrica de acompanhamento com alguns minutos de atraso é
// muito melhor que tela de spinner.
const OV_STALE_MAX_MS = 30 * 60 * 1000;
// Single-flight por chave: vários admins (ou o polling da própria tela) não
// disparam 7 consultas cada um. Quem chega no meio pega a mesma promessa.
const _ovEmVoo = new Map();

// Dispara as tarefas em ondas de `n`, preservando a ordem do resultado. É o
// meio-termo entre rodar tudo em fila (lento) e tudo de uma vez (arrisca o pool,
// que tem max=10 por causa de um incidente de "too many clients" que derrubou
// postback — ver src/database.js). Recebe funções, não promessas: promessa já
// começa a rodar no momento em que é criada, então não daria pra limitar nada.
async function emOndas(tarefas, n) {
    const out = [];
    for (let i = 0; i < tarefas.length; i += n) {
        out.push(...await Promise.all(tarefas.slice(i, i + n).map((t) => t())));
    }
    return out;
}

function revalidarOverview(cacheKey, f, days, meta, key) {
    const jaVoando = _ovEmVoo.get(cacheKey);
    if (jaVoando) return jaVoando;
    const p = overviewWhatsapp(f, days, meta, key)
        .then((data) => {
            _ovCache.set(cacheKey, { at: Date.now(), data });
            return data;
        })
        .finally(() => { _ovEmVoo.delete(cacheKey); });
    _ovEmVoo.set(cacheKey, p);
    return p;
}

// In-memory store for real-time users (keyed by visitor_id)
const activeUsers = new Map();
const ACTIVE_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes of inactivity = offline

// Funnel steps definition (order matters for funnel visualization).
// WhatsApp Spy funnel — ids MUST match those emitted by shared/js/funnel-tracker.js.
//
// REAL main flow (verified against the pages, GENDER_FIRST_V1):
//   index.html (entry) --instant redirect--> phone.html (enter target number + gender)
//   -> hacking animation -> fingerprint scan -> account.html (CREATE ACCOUNT: name+email+phone)
//   -> conversas.html (preview) -> chat.html (preview) -> cta-unified.html (pricing) -> purchase.
// dashboard.html / quiz are a SIDE LOOP (returning users / quiz), not the main flow.
// Anchor = phone_view (spy page), where ~all sessions converge.
// Funil ENXUTO — só etapas com evento REAL captado (sem micro-passos de
// animação/biometria que rodam sozinhos, e sem chat.html que ficou fora do
// fluxo). account_view e conversas_unlock_click passam a ser captados de forma
// robusta (sendBeacon nas páginas) para medir os drops reais.
// `landing_view` saiu da lista: a index.html só redireciona pra phone.html, e o
// evento tem 4 pessoas em 30 dias. Como ele era o passo 1, toda porcentagem de
// conversão saía dividida por ~zero e o "maior drop" apontava sempre pra ele.
// `gender_select` entrou: a etapa existe no funil desde sempre, mas só a página
// inglesa a instrumentava — agora os 6 idiomas disparam (FUNNEL_CANONICAL_V1).
const WHATSAPP_FUNNEL_STEPS = [
    { id: 'phone_view', name: '1. Spy page (view)', order: 1, page: 'phone.html', block: 'engagement', anchor: true },
    { id: 'gender_select', name: '2. Gender selected', order: 2, page: 'phone.html', block: 'engagement' },
    { id: 'phone_submit', name: '3. Number submitted', order: 3, page: 'phone.html', block: 'engagement' },
    { id: 'account_view', name: '4. Create account page', order: 4, page: 'account.html', block: 'engagement' },
    { id: 'email_submit', name: '5. Account created (email)', order: 5, page: 'account.html', block: 'engagement' },
    { id: 'conversas_view', name: '6. Conversations preview', order: 6, page: 'conversas.html', block: 'engagement' },
    { id: 'conversas_unlock_click', name: '7. Unlock clicked', order: 7, page: 'conversas.html', block: 'engagement' },
    { id: 'cta_view', name: '8. Pricing view', order: 8, page: 'cta-unified.html', block: 'engagement' },
    { id: 'plan_select', name: '9. Plan selected', order: 9, page: 'cta-unified.html', block: 'engagement' },
    { id: 'checkout_click', name: '10. Checkout click', order: 10, page: 'cta-unified.html', block: 'engagement' },
    { id: 'purchase', name: '11. Purchase complete', order: 11, page: 'external', block: 'engagement' }
];

// Funil do Instagram. Ele NÃO grava em `funnel_events`: as páginas do Insta não
// carregam o `funnel-tracker.js` e chamam `/api/insta/step`, que carimba a etapa
// mais avançada em colunas `reached_*_at` da própria linha do visitante em
// `insta_stalker_leads`. Por isso, ao escolher "Instagram" no seletor, o card
// vinha ZERADO: a query lia `funnel_events`, que tem ZERO linha de Insta em 7
// dias. E é o MAIOR funil da operação — 7.944 pessoas em 7 dias contra 6.315 do
// WhatsApp.
//
// A lista anterior tinha 12 passos deduzidos do nome das páginas
// (`username_input`, `bruteforce_start`, `story_click`, `plan_select`...) que não
// existem como dado em lugar nenhum. Estes 7 são os que a tabela realmente tem.
// `cta` merece leitura: as páginas de CTA do Insta TÊM guard de e-mail, então
// chegar nele significa ter passado pela captura.
const INSTA_FUNNEL_STEPS = [
    { id: 'analyzing',    name: '1. Analisando o perfil', col: 'reached_analyzing_at',    order: 1, block: 'engagement', anchor: true },
    { id: 'feed',         name: '2. Viu o feed',          col: 'reached_feed_at',         order: 2, block: 'engagement' },
    { id: 'direct',       name: '3. Viu as DMs',          col: 'reached_direct_at',       order: 3, block: 'engagement' },
    { id: 'lead_capture', name: '4. Chegou na captura',   col: 'reached_lead_capture_at', order: 4, block: 'engagement' },
    { id: 'cta',          name: '5. Passou do e-mail',    col: 'reached_cta_at',          order: 5, block: 'engagement' },
    { id: 'checkout',     name: '6. Clicou checkout',     col: 'reached_checkout_at',     order: 6, block: 'engagement' },
    { id: 'purchase',     name: '7. Compra aprovada',     col: null,                      order: 7, block: 'engagement' }
];

// Conta PESSOAS, não linhas. `insta_stalker_leads` tem uma linha por (visitante,
// perfil pesquisado), então quem pesquisa três perfis gera três linhas — isso é
// legítimo, não é duplicata. Mas contar linha inflava o funil de forma DESIGUAL,
// o que é pior que inflar por igual: medido em 30 dias, o topo vinha +36,1% e o
// CTA +18,2%, enquanto o checkout vinha só +2,1%. Ou seja, a conversão aparecia
// bem pior do que é de verdade.
//
// O DISTINCT resolve um segundo problema de graça: a jornada é carimbada só na
// linha mais recente do visitante, então ela fica espalhada entre as linhas dele
// (579 visitantes têm e-mail em umas linhas e não em outras; 391, o CTA). Como
// aqui a pessoa entra na conta se QUALQUER linha dela tiver a etapa, o percurso
// volta a ser lido inteiro, sem precisar consolidar linha nenhuma.
//
// O COALESCE cobre as 70 linhas sem `visitor_id`: sem ele o DISTINCT jogaria
// essas pessoas fora; com ele, cada uma conta como uma.
const PESSOAS_INSTA = (col) =>
    `COUNT(DISTINCT COALESCE(visitor_id, 'linha_' || id)) FILTER (WHERE ${col} IS NOT NULL)::int`;

const TINDER_FUNNEL_STEPS = [
    { id: 'analyzing',    name: '1. Analisando o alvo',   col: 'reached_analyzing_at',    order: 1, block: 'engagement', anchor: true },
    { id: 'profile',      name: '2. Viu o Tinder',        col: 'reached_activity_at',     order: 2, block: 'engagement' },
    { id: 'lead_capture', name: '3. Chegou na captura',   col: 'reached_lead_capture_at', order: 3, block: 'engagement' },
    { id: 'matches',      name: '4. Viu os matches',      col: 'reached_matches_at',      order: 4, block: 'engagement' },
    { id: 'cta',          name: '5. Passou do e-mail',    col: 'reached_cta_at',          order: 5, block: 'engagement' },
    { id: 'checkout',     name: '6. Clicou checkout',     col: 'reached_checkout_at',     order: 6, block: 'engagement' },
    { id: 'purchase',     name: '7. Compra aprovada',     col: null,                      order: 7, block: 'engagement' }
];

// Combined funnel steps for general queries
const FUNNEL_STEPS = WHATSAPP_FUNNEL_STEPS;

// Cleanup inactive users periodically
setInterval(() => {
    const now = Date.now();
    for (const [visitorId, data] of activeUsers) {
        if (now - data.lastSeen > ACTIVE_TIMEOUT_MS) {
            activeUsers.delete(visitorId);
        }
    }
}, 30000).unref?.();

/**
 * POST /api/t/event
 * Track funnel event (called from frontend)
 * Public endpoint - no auth required
 */
router.post('/event', async (req, res) => {
    try {
        const {
            event,           // Event type: page_view, lead_capture, quiz_start, etc.
            funnel,          // Funnel identifier: 'whatsapp-en', 'whatsapp-es', 'insta-es', etc.
            step,            // Optional step name/number
            visitor_id,      // Unique visitor ID (from cookie/localStorage)
            session_id,      // Session ID
            page_url,        // Current page URL
            referrer,        // Referrer URL
            utm_source,
            utm_medium,
            utm_campaign,
            utm_content,
            utm_term,
            metadata         // Any additional data (JSON)
        } = req.body;

        if (!event || !funnel) {
            return res.status(400).json({ error: 'event and funnel are required' });
        }

        const clientIP = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;
        const userAgent = req.headers['user-agent'] || '';
        const vid = visitor_id || `anon_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

        let parsedUtm = {};
        if (page_url) {
            try {
                const u = new URL(page_url);
                parsedUtm = {
                    utm_source: u.searchParams.get('utm_source'),
                    utm_medium: u.searchParams.get('utm_medium'),
                    utm_campaign: u.searchParams.get('utm_campaign'),
                    utm_content: u.searchParams.get('utm_content'),
                    utm_term: u.searchParams.get('utm_term'),
                };
            } catch (_) { /* ignore */ }
        }
        const utmSource = utm_source || parsedUtm.utm_source || null;
        const utmMedium = utm_medium || parsedUtm.utm_medium || null;
        const utmCampaign = utm_campaign || parsedUtm.utm_campaign || null;
        const utmContent = utm_content || parsedUtm.utm_content || null;
        const utmTerm = utm_term || parsedUtm.utm_term || null;

        // Events that should not update currentStep (auxiliary tracking events)
        const auxiliaryEvents = ['time_on_page', 'scroll_depth', 'heartbeat', 'exit_intent', 'page_view'];
        
        // Extract clean page name from URL
        const cleanPage = page_url ? page_url.split('?')[0].split('/').filter(Boolean).pop() || 'index' : '-';

        // Update active users (real-time tracking)
        const existingUser = activeUsers.get(vid);
        activeUsers.set(vid, {
            lastSeen: Date.now(),
            firstSeen: existingUser?.firstSeen || Date.now(),
            funnel,
            // Only update currentStep if it's a real funnel event
            currentStep: auxiliaryEvents.includes(event) ? (existingUser?.currentStep || event) : event,
            page: cleanPage,
            ip: clientIP.replace(/\d+$/, 'xxx'), // Anonymize last octet
            ua: userAgent.substring(0, 100)
        });

        // Painel ao vivo: atualiza a página do visitante na hora e alimenta o feed.
        try {
            if (auxiliaryEvents.includes(event)) presence.touch(vid, { page_url, funnel, referrer }, presenceCtx(req));
            else presence.pushEvent(vid, event, { page_url, funnel, referrer, stage: event }, presenceCtx(req));
        } catch (_) { /* nunca derruba o tracking */ }

        // Insert event into database
        await pool.query(`
            INSERT INTO funnel_events (
                event, event_type, funnel, step, visitor_id, session_id,
                page_url, referrer, ip_address, user_agent,
                utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                metadata, created_at
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW())
        `, [
            event,  // event column (NOT NULL)
            event,  // event_type column
            funnel,
            step || null,
            vid,
            session_id || null,
            page_url || null,
            referrer || null,
            clientIP,
            userAgent,
            utmSource,
            utmMedium,
            utmCampaign,
            utmContent,
            utmTerm,
            metadata ? JSON.stringify(metadata) : null
        ]);

        res.json({ success: true, visitor_id: vid });
    } catch (err) {
        console.error('Funnel event error:', err.message);
        res.status(500).json({ error: 'Failed to track event' });
    }
});

/**
 * POST /api/t/heartbeat
 * Keep user marked as active (called every 30s from frontend)
 */
router.post('/heartbeat', (req, res) => {
    const { visitor_id, funnel, page_url } = req.body;
    
    if (visitor_id) {
        const existing = activeUsers.get(visitor_id) || {};
        activeUsers.set(visitor_id, {
            ...existing,
            lastSeen: Date.now(),
            funnel: funnel || existing.funnel,
            page: page_url || existing.page
        });
        try { presence.touch(visitor_id, { page_url, funnel }, presenceCtx(req)); } catch (_) {}
    }
    
    res.json({ success: true, active_users: activeUsers.size });
});

/**
 * POST /api/t/p — beacon de presença (zspy-live.js, injetado em toda página de
 * funil). Chega por sendBeacon a cada 15s + enter/leave/hidden. Só memória,
 * nada vai pro banco. Responde 204 (sendBeacon ignora o corpo).
 */
router.post('/p', (req, res) => {
    try {
        const b = req.body || {};
        const vid = typeof b.visitor_id === 'string' ? b.visitor_id.slice(0, 80) : '';
        if (vid) {
            presence.touch(vid, {
                page_url: typeof b.page_url === 'string' ? b.page_url.slice(0, 1000) : '',
                funnel: typeof b.funnel === 'string' ? b.funnel.slice(0, 30) : '',
                referrer: typeof b.referrer === 'string' ? b.referrer : '',
                leave: !!b.leave,
                hidden: !!b.hidden,
            }, presenceCtx(req));
        }
    } catch (_) { /* fail-open */ }
    res.status(204).end();
});

/**
 * GET /api/admin/funnel-analytics/realtime
 * Get real-time active users
 */
router.get('/realtime', authenticateToken, requireAdmin, (req, res) => {
    const users = [];
    const now = Date.now();
    
    for (const [visitorId, data] of activeUsers) {
        if (now - data.lastSeen <= ACTIVE_TIMEOUT_MS) {
            users.push({
                visitor_id: visitorId.substring(0, 12) + '...',
                funnel: data.funnel,
                current_step: data.currentStep,
                page: data.page,
                active_for: Math.round((now - (data.firstSeen || data.lastSeen)) / 1000),
                last_activity: Math.round((now - data.lastSeen) / 1000)
            });
        }
    }

    // Group by funnel
    const byFunnel = {};
    users.forEach(u => {
        if (!byFunnel[u.funnel]) byFunnel[u.funnel] = [];
        byFunnel[u.funnel].push(u);
    });

    res.json({
        total_active: users.length,
        by_funnel: byFunnel,
        users: users.slice(0, 50) // Limit to 50 most recent
    });
});

/**
 * GET /api/admin/funnel-analytics/stats
 * Get funnel statistics for a time period
 */
router.get('/stats', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { funnel, days = 7 } = req.query;
        const daysInt = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);

        // Build WHERE clause
        let whereClause = 'WHERE created_at >= NOW() - $1::interval';
        const params = [`${daysInt} days`];
        
        if (funnel) {
            whereClause += ' AND funnel = $2';
            params.push(funnel);
        }

        // Get event counts by type
        const eventCounts = await pool.query(`
            SELECT 
                event_type,
                COUNT(DISTINCT visitor_id) as unique_users,
                COUNT(*) as total_events
            FROM funnel_events
            ${whereClause}
            GROUP BY event_type
            ORDER BY MIN(created_at)
        `, params);

        // Get daily breakdown
        const dailyStats = await pool.query(`
            SELECT 
                DATE(created_at) as date,
                event_type,
                COUNT(DISTINCT visitor_id) as unique_users
            FROM funnel_events
            ${whereClause}
            GROUP BY DATE(created_at), event_type
            ORDER BY DATE(created_at)
        `, params);

        // Get unique visitors per funnel
        const funnelStats = await pool.query(`
            SELECT 
                funnel,
                COUNT(DISTINCT visitor_id) as unique_visitors,
                COUNT(*) as total_events
            FROM funnel_events
            ${whereClause.replace('$2', funnel ? '$2' : '$999')}
            GROUP BY funnel
            ORDER BY unique_visitors DESC
        `, funnel ? params : [params[0]]);

        // Build funnel visualization data
        const funnelData = FUNNEL_STEPS.map(step => {
            const found = eventCounts.rows.find(r => r.event_type === step.id);
            return {
                ...step,
                unique_users: found ? parseInt(found.unique_users) : 0,
                total_events: found ? parseInt(found.total_events) : 0
            };
        });

        // Calculate conversion rates between steps
        for (let i = 1; i < funnelData.length; i++) {
            const prev = funnelData[i - 1].unique_users;
            const curr = funnelData[i].unique_users;
            funnelData[i].conversion_rate = prev > 0 ? ((curr / prev) * 100).toFixed(1) : 0;
            funnelData[i].drop_off = prev > 0 ? (((prev - curr) / prev) * 100).toFixed(1) : 0;
        }
        funnelData[0].conversion_rate = 100;
        funnelData[0].drop_off = 0;

        res.json({
            period: `${daysInt} days`,
            funnel_filter: funnel || 'all',
            funnel_steps: funnelData,
            by_funnel: funnelStats.rows,
            daily: dailyStats.rows,
            active_now: activeUsers.size
        });
    } catch (err) {
        console.error('Funnel stats error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/admin/funnel-analytics/bottlenecks
 * Identify conversion bottlenecks
 */
router.get('/bottlenecks', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { funnel, days = 7 } = req.query;
        const daysInt = Math.min(Math.max(parseInt(days, 10) || 7, 1), 90);

        let whereClause = 'WHERE created_at >= NOW() - $1::interval';
        const params = [`${daysInt} days`];
        
        if (funnel) {
            whereClause += ' AND funnel = $2';
            params.push(funnel);
        }

        // Get visitors who reached each step
        const stepReach = await pool.query(`
            SELECT 
                event_type,
                COUNT(DISTINCT visitor_id) as users
            FROM funnel_events
            ${whereClause}
            GROUP BY event_type
        `, params);

        const stepMap = new Map(stepReach.rows.map(r => [r.event_type, parseInt(r.users)]));

        // Calculate bottlenecks
        const bottlenecks = [];
        for (let i = 1; i < FUNNEL_STEPS.length; i++) {
            const prevStep = FUNNEL_STEPS[i - 1];
            const currStep = FUNNEL_STEPS[i];
            const prevUsers = stepMap.get(prevStep.id) || 0;
            const currUsers = stepMap.get(currStep.id) || 0;
            
            if (prevUsers > 0) {
                const dropOff = ((prevUsers - currUsers) / prevUsers) * 100;
                const lostUsers = prevUsers - currUsers;
                
                bottlenecks.push({
                    from_step: prevStep.name,
                    to_step: currStep.name,
                    users_before: prevUsers,
                    users_after: currUsers,
                    lost_users: lostUsers,
                    drop_off_percent: dropOff.toFixed(1),
                    severity: dropOff > 50 ? 'critical' : dropOff > 30 ? 'high' : dropOff > 15 ? 'medium' : 'low'
                });
            }
        }

        // Sort by drop-off percentage (worst first)
        bottlenecks.sort((a, b) => parseFloat(b.drop_off_percent) - parseFloat(a.drop_off_percent));

        res.json({
            period: `${daysInt} days`,
            funnel_filter: funnel || 'all',
            bottlenecks,
            worst_bottleneck: bottlenecks[0] || null,
            recommendations: generateRecommendations(bottlenecks)
        });
    } catch (err) {
        console.error('Bottlenecks error:', err);
        res.status(500).json({ error: err.message });
    }
});

function generateRecommendations(bottlenecks) {
    const recommendations = [];
    
    for (const b of bottlenecks.slice(0, 3)) {
        if (b.severity === 'critical' || b.severity === 'high') {
            if (b.to_step.includes('Lead')) {
                recommendations.push(`🔴 ${b.drop_off_percent}% drop at lead capture - Consider simplifying the form or adding social proof`);
            } else if (b.to_step.includes('Quiz')) {
                recommendations.push(`🔴 ${b.drop_off_percent}% drop at quiz - Quiz may be too long or confusing`);
            } else if (b.to_step.includes('CTA') || b.to_step.includes('Pricing')) {
                recommendations.push(`🟡 ${b.drop_off_percent}% drop at pricing - Test different price points or add urgency`);
            } else if (b.to_step.includes('Checkout')) {
                recommendations.push(`🔴 ${b.drop_off_percent}% drop at checkout - Price objection? Add guarantees or payment options`);
            }
        }
    }
    
    return recommendations;
}

/**
 * GET /api/admin/funnel-analytics/visitors
 * Get recent visitor journeys
 */
router.get('/visitors', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { funnel, limit = 50 } = req.query;
        const limitInt = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);

        let whereClause = '';
        const params = [limitInt];
        
        if (funnel) {
            whereClause = 'WHERE funnel = $2';
            params.push(funnel);
        }

        // Get recent visitors with their journey
        const visitors = await pool.query(`
            WITH visitor_journeys AS (
                SELECT 
                    visitor_id,
                    funnel,
                    array_agg(event_type ORDER BY created_at) as journey,
                    MIN(created_at) as first_seen,
                    MAX(created_at) as last_seen,
                    COUNT(*) as total_events,
                    MAX(CASE WHEN event_type = 'purchase' THEN 1 ELSE 0 END) as converted
                FROM funnel_events
                ${whereClause}
                GROUP BY visitor_id, funnel
                ORDER BY MAX(created_at) DESC
                LIMIT $1
            )
            SELECT * FROM visitor_journeys
        `, params);

        res.json({
            visitors: visitors.rows.map(v => ({
                visitor_id: v.visitor_id.substring(0, 12) + '...',
                funnel: v.funnel,
                journey: v.journey,
                journey_display: v.journey.join(' → '),
                first_seen: v.first_seen,
                last_seen: v.last_seen,
                total_events: parseInt(v.total_events),
                converted: v.converted === 1,
                time_on_site: Math.round((new Date(v.last_seen) - new Date(v.first_seen)) / 1000)
            }))
        });
    } catch (err) {
        console.error('Visitors error:', err);
        res.status(500).json({ error: err.message });
    }
});

/**
 * GET /api/admin/funnel-analytics/overview
 * Funil etapa-a-etapa (passagem, drop-off e receita) de UM funil, com
 * breakdown diário. Escopo por funnel-registry (evWhere por page_url — robusto
 * a mudanças na coluna `funnel`). Receita ligada às transactions reais.
 */
/**
 * Overview do funil do Instagram, lido de `insta_stalker_leads`.
 *
 * Devolve o MESMO formato do overview do WhatsApp pra reusar a tela inteira sem
 * mexer no frontend. Duas diferenças honestas:
 *  - `spy_micro`/`spy_daily` vêm nulos: são o micro-funil da spy page do
 *    WhatsApp e não existem aqui. O `foRenderSpy` já trata ausência.
 *  - `reached` é igual a `users`: no Insta a etapa é carimbada por rank
 *    monotônico (`furthest_step_rank`), então não existe a distinção entre
 *    "passagem inferida" e "disparo direto" que faz sentido no WhatsApp.
 *
 * A coorte é por `created_at` da linha (quando a pessoa entrou), igual à coorte
 * do WhatsApp, que ancora em quem entrou pela spy page.
 */
async function overviewInstagram(f, days, meta) {
    const passos = INSTA_FUNNEL_STEPS.filter((s) => s.col);
    const janela = `created_at >= now() - interval '${days} days'`;

    const totais = await pool.query(`
        SELECT ${passos.map((s) => `${PESSOAS_INSTA(s.col)} AS ${s.id}`).join(',\n               ')}
        FROM insta_stalker_leads
        WHERE language = $1 AND ${janela}
    `, [f.lang]);
    const porPasso = totais.rows[0] || {};

    const rev = await pool.query(`
        SELECT ${COMPRADORES} AS purchases,
               round(coalesce(sum(${TX_VALUE}),0),2)::float AS revenue
        FROM transactions
        WHERE (${f.txWhere}) AND ${APPROVED_TX} AND ${janela}
    `);
    const purchases = rev.rows[0]?.purchases || 0;
    const revenue = rev.rows[0]?.revenue || 0;

    const diario = await pool.query(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
               ${passos.map((s) => `${PESSOAS_INSTA(s.col)} AS ${s.id}`).join(',\n               ')}
        FROM insta_stalker_leads
        WHERE language = $1 AND ${janela}
        GROUP BY 1 ORDER BY 1
    `, [f.lang]);
    const txDiario = await pool.query(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
               ${COMPRADORES} AS purchases,
               round(coalesce(sum(${TX_VALUE}),0),2)::float AS revenue
        FROM transactions
        WHERE (${f.txWhere}) AND ${APPROVED_TX} AND ${janela}
        GROUP BY 1 ORDER BY 1
    `);
    const mapaDia = new Map();
    for (const r of diario.rows) mapaDia.set(r.day, { ...r, purchases: 0, revenue: 0 });
    for (const r of txDiario.rows) {
        const d = mapaDia.get(r.day) || { day: r.day };
        d.purchases = r.purchases; d.revenue = r.revenue;
        mapaDia.set(r.day, d);
    }
    const daily = [...mapaDia.values()].sort((a, b) => a.day.localeCompare(b.day));

    const anchor = porPasso[passos[0].id] || 0;
    const valuePerVisitor = anchor > 0 ? revenue / anchor : 0;

    const steps = [];
    let anterior = null;
    for (const s of INSTA_FUNNEL_STEPS) {
        const users = s.col ? (porPasso[s.id] || 0) : purchases;
        const pctAnchor = anchor > 0 ? +(users / anchor * 100).toFixed(1) : 0;
        let convFromPrev = null, dropFromPrev = null, lostUsers = 0, estLost = 0;
        if (anterior !== null && anterior > 0) {
            convFromPrev = +(users / anterior * 100).toFixed(1);
            dropFromPrev = Math.max(0, +(100 - convFromPrev).toFixed(1));
            lostUsers = Math.max(0, anterior - users);
            estLost = +(lostUsers * valuePerVisitor).toFixed(2);
        }
        steps.push({
            id: s.id, name: s.name, block: s.block, anchor: !!s.anchor,
            users, reached: users, pct_anchor: pctAnchor,
            conv_from_prev: convFromPrev, drop_from_prev: dropFromPrev,
            lost_users: lostUsers, est_lost_revenue: estLost,
        });
        anterior = users;
    }

    const engajados = steps.filter((s) => s.drop_from_prev !== null && !s.anchor);
    const worst = engajados.slice().sort((a, b) => b.est_lost_revenue - a.est_lost_revenue)[0] || null;

    return {
        success: true,
        funnel: f.key,
        label: meta.label || f.key,
        currency: meta.currency || 'USD',
        days,
        tz: TZ,
        anchor_step: passos[0].id,
        visitors_anchor: anchor,
        purchases,
        revenue,
        aov: purchases > 0 ? +(revenue / purchases).toFixed(2) : 0,
        value_per_visitor: +valuePerVisitor.toFixed(2),
        overall_cvr: anchor > 0 ? +(purchases / anchor * 100).toFixed(2) : 0,
        steps,
        worst_bottleneck: worst,
        daily,
        daily_cols: passos.map((s) => ({ key: s.id, label: s.name.replace(/^\d+\.\s*/, '') })),
        spy_micro: null,
        spy_daily: [],
        source: 'insta_stalker_leads',
        generatedAt: new Date().toISOString(),
    };
}

async function overviewTinder(f, days, meta) {
    const passos = TINDER_FUNNEL_STEPS.filter((s) => s.col);
    const janela = `created_at >= now() - interval '${days} days'`;

    const totais = await pool.query(`
        SELECT ${passos.map((s) => `${PESSOAS_INSTA(s.col)} AS ${s.id}`).join(',\n               ')}
        FROM tinder_spy_leads
        WHERE language = $1 AND ${janela}
    `, [f.lang]);
    const porPasso = totais.rows[0] || {};

    const rev = await pool.query(`
        SELECT ${COMPRADORES} AS purchases,
               round(coalesce(sum(${TX_VALUE}),0),2)::float AS revenue
        FROM transactions
        WHERE (${f.txWhere}) AND ${APPROVED_TX} AND ${janela}
    `);
    const purchases = rev.rows[0]?.purchases || 0;
    const revenue = rev.rows[0]?.revenue || 0;

    const diario = await pool.query(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
               ${passos.map((s) => `${PESSOAS_INSTA(s.col)} AS ${s.id}`).join(',\n               ')}
        FROM tinder_spy_leads
        WHERE language = $1 AND ${janela}
        GROUP BY 1 ORDER BY 1
    `, [f.lang]);
    const txDiario = await pool.query(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
               ${COMPRADORES} AS purchases,
               round(coalesce(sum(${TX_VALUE}),0),2)::float AS revenue
        FROM transactions
        WHERE (${f.txWhere}) AND ${APPROVED_TX} AND ${janela}
        GROUP BY 1 ORDER BY 1
    `);
    const mapaDia = new Map();
    for (const r of diario.rows) mapaDia.set(r.day, { ...r, purchases: 0, revenue: 0 });
    for (const r of txDiario.rows) {
        const d = mapaDia.get(r.day) || { day: r.day };
        d.purchases = r.purchases; d.revenue = r.revenue;
        mapaDia.set(r.day, d);
    }
    const daily = [...mapaDia.values()].sort((a, b) => a.day.localeCompare(b.day));

    const anchor = porPasso[passos[0].id] || 0;
    const valuePerVisitor = anchor > 0 ? revenue / anchor : 0;

    const steps = [];
    let anterior = null;
    for (const s of TINDER_FUNNEL_STEPS) {
        const users = s.col ? (porPasso[s.id] || 0) : purchases;
        const pctAnchor = anchor > 0 ? +(users / anchor * 100).toFixed(1) : 0;
        let convFromPrev = null, dropFromPrev = null, lostUsers = 0, estLost = 0;
        if (anterior !== null && anterior > 0) {
            convFromPrev = +(users / anterior * 100).toFixed(1);
            dropFromPrev = Math.max(0, +(100 - convFromPrev).toFixed(1));
            lostUsers = Math.max(0, anterior - users);
            estLost = +(lostUsers * valuePerVisitor).toFixed(2);
        }
        steps.push({
            id: s.id, name: s.name, block: s.block, anchor: !!s.anchor,
            users, reached: users, pct_anchor: pctAnchor,
            conv_from_prev: convFromPrev, drop_from_prev: dropFromPrev,
            lost_users: lostUsers, est_lost_revenue: estLost,
        });
        anterior = users;
    }

    const engajados = steps.filter((s) => s.drop_from_prev !== null && !s.anchor);
    const worst = engajados.slice().sort((a, b) => b.est_lost_revenue - a.est_lost_revenue)[0] || null;

    return {
        success: true,
        funnel: f.key,
        label: meta.label || f.key,
        currency: meta.currency || 'USD',
        days,
        tz: TZ,
        anchor_step: passos[0].id,
        visitors_anchor: anchor,
        purchases,
        revenue,
        aov: purchases > 0 ? +(revenue / purchases).toFixed(2) : 0,
        value_per_visitor: +valuePerVisitor.toFixed(2),
        overall_cvr: anchor > 0 ? +(purchases / anchor * 100).toFixed(2) : 0,
        steps,
        worst_bottleneck: worst,
        daily,
        daily_cols: passos.map((s) => ({ key: s.id, label: s.name.replace(/^\d+\.\s*/, '') })),
        spy_micro: null,
        spy_daily: [],
        source: 'tinder_spy_leads',
        generatedAt: new Date().toISOString(),
    };
}

// Extraído de dentro da rota /overview pra poder ser recalculado em segundo
// plano. Sem isso o cache "velho mas serve" não existe: só dá pra entregar um
// snapshot vencido na hora se houver como remontá-lo atrás do usuário.
async function overviewWhatsapp(f, days, meta, key) {
        const trackedSteps = WHATSAPP_FUNNEL_STEPS.filter((s) => s.id !== 'purchase');
        const rankCase = trackedSteps.map((s) => `WHEN '${s.id}' THEN ${s.order}`).join(' ');

        // As sete consultas abaixo são disparadas de uma vez e esperadas juntas.
        // São leituras independentes — nenhum SQL usa resultado de outro — e antes
        // rodavam em fila, com `await` uma atrás da outra, o que somava ~36s. Em
        // paralelo o custo passa a ser o da mais lenta. Estavam espalhadas pelo
        // corpo da função, cada uma junto do seu processamento; precisaram vir pra
        // cá porque o processamento intermediário bloqueava o disparo da próxima.
        const [stepsQ, directQ, revQ, dailyEvQ, dailyTxQ, spyDailyQ, spyWinQ] = await emOndas([
            () => pool.queryRetry(`
            WITH ev AS (
                SELECT visitor_id, ${EVENT_ALIAS_SQL} AS step
                FROM funnel_events
                WHERE (${f.evWhere}) AND created_at >= now() - interval '${days} days'
                    AND visitor_id IS NOT NULL AND visitor_id NOT LIKE 'v_test_%'
                    AND ${excluirDuplicatas()}
            ),
            cohort AS (
                SELECT DISTINCT visitor_id FROM ev WHERE step = 'phone_view'
            ),
            ranked AS (
                SELECT e.visitor_id, MAX(CASE e.step ${rankCase} ELSE 0 END) AS max_rank
                FROM ev e
                WHERE e.visitor_id IN (SELECT visitor_id FROM cohort)
                GROUP BY e.visitor_id
            )
            SELECT max_rank, COUNT(*)::int AS users FROM ranked GROUP BY max_rank`),
            () => pool.queryRetry(`
            WITH ev AS (
                SELECT visitor_id, ${EVENT_ALIAS_SQL} AS step
                FROM funnel_events
                WHERE (${f.evWhere}) AND created_at >= now() - interval '${days} days'
                    AND visitor_id IS NOT NULL AND visitor_id NOT LIKE 'v_test_%'
                    AND ${excluirDuplicatas()}
            ),
            cohort AS (SELECT DISTINCT visitor_id FROM ev WHERE step = 'phone_view')
            SELECT step, COUNT(DISTINCT visitor_id)::int AS n
            FROM ev
            WHERE visitor_id IN (SELECT visitor_id FROM cohort)
            GROUP BY step`),
            () => pool.queryRetry(`
            SELECT ${COMPRADORES} AS purchases,
                         round(coalesce(sum(${TX_VALUE}),0),2)::float AS revenue
            FROM transactions
            WHERE (${f.txWhere}) AND ${APPROVED_TX} AND created_at >= now() - interval '${days} days'`),
            () => pool.queryRetry(`
            WITH ev AS (
                SELECT visitor_id, (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                             ${EVENT_ALIAS_SQL} AS step
                FROM funnel_events
                WHERE (${f.evWhere}) AND created_at >= now() - interval '${days} days'
                    AND visitor_id IS NOT NULL AND visitor_id NOT LIKE 'v_test_%'
                    AND ${excluirDuplicatas()}
            )
            SELECT day,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_view')::int AS phone_view,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='email_submit')::int AS email_submit,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='conversas_view')::int AS conversas_view,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='cta_view')::int AS cta_view,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='checkout_click')::int AS checkout_click
            FROM ev GROUP BY day ORDER BY day`),
            () => pool.queryRetry(`
            SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                         ${COMPRADORES} AS purchases,
                         round(coalesce(sum(${TX_VALUE}),0),2)::float AS revenue
            FROM transactions
            WHERE (${f.txWhere}) AND ${APPROVED_TX} AND created_at >= now() - interval '${days} days'
            GROUP BY 1 ORDER BY 1`),
            () => pool.queryRetry(`
            WITH ev AS (
                SELECT visitor_id, (created_at AT TIME ZONE '${TZ}')::date::text AS day,
                             ${EVENT_ALIAS_SQL} AS step
                FROM funnel_events
                WHERE (${f.evWhere}) AND created_at >= now() - interval '${days} days'
                    AND visitor_id IS NOT NULL AND visitor_id NOT LIKE 'v_test_%'
                    AND ${excluirDuplicatas()}
            )
            SELECT day,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_view')::int AS spy,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='gender_select')::int AS gender,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_focus')::int AS focus,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_submit')::int AS submit,
                         COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_submit_error')::int AS errors
            FROM ev GROUP BY day ORDER BY day`),
            () => pool.queryRetry(`
            WITH ev AS (
                SELECT visitor_id, ${EVENT_ALIAS_SQL} AS step
                FROM funnel_events
                WHERE (${f.evWhere}) AND created_at >= now() - interval '${days} days'
                    AND visitor_id IS NOT NULL AND visitor_id NOT LIKE 'v_test_%'
                    AND ${excluirDuplicatas()}
            )
            SELECT
                COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_view')::int AS spy,
                COUNT(DISTINCT visitor_id) FILTER (WHERE step='gender_select')::int AS gender,
                COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_focus')::int AS focus,
                COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_submit')::int AS submit,
                COUNT(DISTINCT visitor_id) FILTER (WHERE step='phone_submit_error')::int AS errors
            FROM ev`),
        ], 3);

        // 1) FUNIL POR COORTE: ancora na spy page (phone_view) e mede ATE ONDE cada
        // visitante avançou (max step alcançado). Isso torna o funil monotônico e
        // reflete a jornada linear real — sem inflar conversas/cta com tráfego de
        // outros caminhos (mtz, links diretos, quiz) que não passaram pelo phone.
        const rankCount = new Map(stepsQ.rows.map((r) => [r.max_rank, r.users]));
        const usersAtOrder = (order) => { let n = 0; for (const [rk, c] of rankCount) if (rk >= order) n += c; return n; };
        const usersByStep = new Map(trackedSteps.map((s) => [s.id, usersAtOrder(s.order)]));

        // 1b) DIRETO: quantos visitantes da coorte REALMENTE dispararam o evento de
        // cada etapa (sem inferência monotônica). É a etapa "marcada" de fato pelo
        // usuário — inclui tanto os eventos novos (beacon) quanto os aliases legados.
        const directByStep = new Map(directQ.rows.map((r) => [r.step, r.n]));

        // 2) receita + compras aprovadas do funil (janela)
        const purchases = revQ.rows[0]?.purchases || 0;
        const revenue = revQ.rows[0]?.revenue || 0;

        // 3) breakdown diário: tráfego (etapas-chave) + compras/receita
        const dailyMap = new Map();
        for (const r of dailyEvQ.rows) dailyMap.set(r.day, { day: r.day, phone_view: r.phone_view, email_submit: r.email_submit, conversas_view: r.conversas_view, cta_view: r.cta_view, checkout_click: r.checkout_click, purchases: 0, revenue: 0 });
        for (const r of dailyTxQ.rows) {
            const d = dailyMap.get(r.day) || { day: r.day, phone_view: 0, email_submit: 0, conversas_view: 0, cta_view: 0, checkout_click: 0 };
            d.purchases = r.purchases; d.revenue = r.revenue;
            dailyMap.set(r.day, d);
        }
        const daily = [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day));

        // 3b) MICRO-FUNIL DA SPY PAGE (diagnóstico do gargalo nº1: entrada do número)
        // spy_view → escolheu gênero → focou o campo → submeteu (+ erros de validação).
        // Mede, dia a dia, ONDE o visitante trava antes de mandar o número.
        const spyDaily = spyDailyQ.rows.map((r) => ({
            day: r.day, spy: r.spy, gender: r.gender, focus: r.focus, submit: r.submit, errors: r.errors,
        }));
        // resumo (janela): distinct real por evento
        const sw = spyWinQ.rows[0] || { spy: 0, gender: 0, focus: 0, submit: 0, errors: 0 };
        const pctOf = (n, d) => (d > 0 ? +(n / d * 100).toFixed(1) : 0);
        const spyMicro = {
            spy: sw.spy, gender: sw.gender, focus: sw.focus, submit: sw.submit, errors: sw.errors,
            spy_to_gender: pctOf(sw.gender, sw.spy),
            gender_to_focus: pctOf(sw.focus, sw.gender),
            focus_to_submit: pctOf(sw.submit, sw.focus),
            spy_to_submit: pctOf(sw.submit, sw.spy),
            instrumented: (sw.gender + sw.focus) > 0, // eventos novos já coletando?
        };

        // 4) monta as etapas com passagem/drop/receita perdida (funil monotônico)
        const anchor = usersByStep.get('phone_view') || 0;
        const valuePerVisitor = anchor > 0 ? revenue / anchor : 0;

        const steps = [];
        let prevUsers = null;
        for (const s of WHATSAPP_FUNNEL_STEPS) {
            const users = s.id === 'purchase' ? purchases : (usersByStep.get(s.id) || 0);
            // "reached" = disparo DIRETO do evento da etapa (sem inferência). Para
            // purchase usamos as compras aprovadas (não há evento no funnel_events).
            const reached = s.id === 'purchase' ? purchases : (directByStep.get(s.id) || 0);
            const pctAnchor = anchor > 0 ? +(users / anchor * 100).toFixed(1) : 0;
            let convFromPrev = null, dropFromPrev = null, lostUsers = 0, estLost = 0;
            if (prevUsers !== null && prevUsers > 0) {
                convFromPrev = +(users / prevUsers * 100).toFixed(1);
                dropFromPrev = Math.max(0, +(100 - convFromPrev).toFixed(1));
                lostUsers = Math.max(0, prevUsers - users);
                estLost = +(lostUsers * valuePerVisitor).toFixed(2);
            }
            steps.push({ id: s.id, name: s.name, block: s.block, anchor: !!s.anchor, users, reached, pct_anchor: pctAnchor, conv_from_prev: convFromPrev, drop_from_prev: dropFromPrev, lost_users: lostUsers, est_lost_revenue: estLost });
            prevUsers = users;
        }

        // pior gargalo: maior perda de receita estimada entre etapas pós-âncora
        const engaged = steps.filter((s) => s.block === 'engagement' && s.drop_from_prev !== null && !s.anchor);
        const worst = engaged.slice().sort((a, b) => b.est_lost_revenue - a.est_lost_revenue)[0] || null;

        const data = {
            success: true,
            funnel: key,
            label: meta.label || key,
            currency: meta.currency || 'USD',
            days,
            tz: TZ,
            anchor_step: 'phone_view',
            visitors_anchor: anchor,
            purchases,
            revenue,
            aov: purchases > 0 ? +(revenue / purchases).toFixed(2) : 0,
            value_per_visitor: +valuePerVisitor.toFixed(2),
            overall_cvr: anchor > 0 ? +(purchases / anchor * 100).toFixed(2) : 0,
            steps,
            worst_bottleneck: worst,
            daily,
            // Colunas da tabela por dia. Antes estavam fixas no HTML com os nomes
            // do WhatsApp, o que impedia reusar a tela pro Insta.
            daily_cols: [
                { key: 'phone_view',     label: 'Spy' },
                { key: 'email_submit',   label: 'Conta criada' },
                { key: 'conversas_view', label: 'Conversas' },
                { key: 'cta_view',       label: 'Preço' },
                { key: 'checkout_click', label: 'Checkout' },
            ],
            spy_micro: spyMicro,
            spy_daily: spyDaily,
            source: 'funnel_events',
            generatedAt: new Date().toISOString(),
        };
    return data;
}

router.get('/overview', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const key = String(req.query.funnel || 'whatsapp-en');
        const f = funnelRegistry.get(key);
        if (!f) return res.status(400).json({ error: 'unknown funnel key' });
        const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 90);

        const meta = funnelRegistry.list().find((x) => x.key === key) || {};
        const cacheKey = key + ':' + days;
        const force = req.query.force === '1';

        // Instagram vem de outra tabela — ver comentário em overviewInstagram().
        // É consulta barata (0,2s), então não precisa de cache velho.
        if (f.channel === 'instagram') {
            const hitI = _ovCache.get(cacheKey);
            if (!force && hitI && (Date.now() - hitI.at) < OV_TTL_MS) {
                return res.json({ ...hitI.data, cached: true, ageMs: Date.now() - hitI.at });
            }
            const data = await overviewInstagram(f, days, meta);
            _ovCache.set(cacheKey, { at: Date.now(), data });
            return res.json({ ...data, cached: false, ageMs: 0 });
        }

        if (f.channel === 'tinder') {
            const hitT = _ovCache.get(cacheKey);
            if (!force && hitT && (Date.now() - hitT.at) < OV_TTL_MS) {
                return res.json({ ...hitT.data, cached: true, ageMs: Date.now() - hitT.at });
            }
            const data = await overviewTinder(f, days, meta);
            _ovCache.set(cacheKey, { at: Date.now(), data });
            return res.json({ ...data, cached: false, ageMs: 0 });
        }

        const hit = _ovCache.get(cacheKey);
        const idade = hit ? Date.now() - hit.at : Infinity;

        // Dentro do TTL: resposta imediata.
        if (!force && hit && idade < OV_TTL_MS) {
            return res.json({ ...hit.data, cached: true, ageMs: idade });
        }

        // Fora do TTL, mas com snapshot utilizável: entrega agora e recalcula
        // atrás. É isto que tira o caminho lento da frente do usuário — este
        // card levava 36s porque as 7 consultas rodam em fila, e o cache de 15s
        // que existia aqui vencia quase junto com o próprio cálculo.
        if (!force && hit && idade < OV_STALE_MAX_MS) {
            revalidarOverview(cacheKey, f, days, meta, key).catch(() => {});
            return res.json({ ...hit.data, cached: true, stale: true, ageMs: idade });
        }

        // Sem nada em cache (primeiro acesso ou logo depois de um deploy): não
        // tem alternativa, espera.
        const data = await revalidarOverview(cacheKey, f, days, meta, key);
        res.json({ ...data, cached: false, ageMs: 0 });
    } catch (err) {
        console.error('Funnel overview error:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
