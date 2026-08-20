/**
 * Funnel Analytics System
 * Real-time tracking of user journey through funnel steps
 */
const express = require('express');
const router = express.Router();
const { authenticateToken, requireAdmin } = require('../middleware');
const pool = require('../database');

// In-memory store for real-time users (keyed by visitor_id)
const activeUsers = new Map();
const ACTIVE_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes of inactivity = offline

// Funnel steps definition (order matters for funnel visualization)
// WhatsApp Spy funnel steps (ordem real do fluxo)
const WHATSAPP_FUNNEL_STEPS = [
    { id: 'landing_view', name: '1. Email Capture', order: 1, page: 'index.html' },
    { id: 'email_submit', name: '1b. Email Submitted', order: 2, page: 'index.html' },
    { id: 'quiz_start', name: '2. Quiz Started', order: 3, page: 'quiz/index.html' },
    { id: 'quiz_q1', name: '2a. Quiz Q1 Answered', order: 4, page: 'quiz/index.html' },
    { id: 'quiz_q2', name: '2b. Quiz Q2 Answered', order: 5, page: 'quiz/index.html' },
    { id: 'quiz_q3', name: '2c. Quiz Q3 Answered', order: 6, page: 'quiz/index.html' },
    { id: 'quiz_complete', name: '2d. Quiz Completed', order: 7, page: 'quiz/index.html' },
    { id: 'dashboard_view', name: '3. Dashboard View', order: 8, page: 'dashboard.html' },
    { id: 'gender_select', name: '3b. Gender Selected', order: 9, page: 'dashboard.html' },
    { id: 'phone_view', name: '4. Phone Input View', order: 10, page: 'phone.html' },
    { id: 'phone_submit', name: '4b. Phone Submitted', order: 11, page: 'phone.html' },
    { id: 'hacking_start', name: '4c. Hacking Started', order: 12, page: 'phone.html' },
    { id: 'hacking_profile_found', name: '4d. Profile Found', order: 13, page: 'phone.html' },
    { id: 'hacking_analysis_start', name: '4e. Analysis Started', order: 14, page: 'phone.html' },
    { id: 'hacking_complete', name: '4f. Hacking Complete', order: 15, page: 'phone.html' },
    { id: 'conversas_view', name: '5. Conversations View', order: 16, page: 'conversas.html' },
    { id: 'conversas_modal_close', name: '5b. Modal Closed', order: 17, page: 'conversas.html' },
    { id: 'conversas_unlock_click', name: '5c. Unlock Clicked', order: 18, page: 'conversas.html' },
    { id: 'cta_view', name: '6. CTA/Pricing View', order: 19, page: 'cta-unified.html' },
    { id: 'plan_essentials_click', name: '6b. Essentials Clicked', order: 20, page: 'cta-unified.html' },
    { id: 'plan_complete_click', name: '6c. Complete Clicked', order: 21, page: 'cta-unified.html' },
    { id: 'checkout_click', name: '6d. Checkout Click', order: 22, page: 'cta-unified.html' },
    { id: 'purchase', name: '7. Purchase Complete', order: 23, page: 'external' }
];

// Insta Stalker funnel steps
const INSTA_FUNNEL_STEPS = [
    { id: 'landing_view', name: 'Landing Page', order: 1, page: 'index.html' },
    { id: 'username_input', name: 'Username Entered', order: 2, page: 'index.html' },
    { id: 'gender_select', name: 'Gender Selected', order: 3, page: 'index.html' },
    { id: 'bruteforce_start', name: 'Brute Force Started', order: 4, page: 'index.html' },
    { id: 'bruteforce_complete', name: 'Brute Force Complete', order: 5, page: 'index.html' },
    { id: 'feed_view', name: 'Feed/Stories View', order: 6, page: 'feed.html' },
    { id: 'story_click', name: 'Story Clicked', order: 7, page: 'feed.html' },
    { id: 'direct_view', name: 'DMs View', order: 8, page: 'direct.html' },
    { id: 'cta_view', name: 'CTA/Pricing View', order: 9, page: 'cta.html' },
    { id: 'plan_select', name: 'Plan Selected', order: 10, page: 'cta.html' },
    { id: 'checkout_click', name: 'Checkout Click', order: 11, page: 'cta.html' },
    { id: 'purchase', name: 'Purchase Complete', order: 12, page: 'external' }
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
    }
    
    res.json({ success: true, active_users: activeUsers.size });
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

module.exports = router;
