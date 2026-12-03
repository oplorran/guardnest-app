const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware');
const { getMonetizzeToken } = require('../services/monetizze');
const { sendToFacebookCAPI, sendMissingCAPIPurchases, backfillTransactionFbcFbp } = require('../services/facebook-capi');
const { parseMonetizzeDate } = require('../helpers');

// Shared in-memory postback storage from postbacks module
const { recentPostbacks } = require('./postbacks');

// ==================== DEBUG ENDPOINTS ====================

// Verifica o "dump" de e-mail (look-alike). Dado um e-mail (real OU look-alike),
// mostra o mapeamento real<->email_checkout em leads/insta_stalker_leads e o
// e-mail gravado em transactions (que deve ser o REAL, resolvido no postback).
router.get('/api/admin/debug/lookalike-check', authenticateToken, async (req, res) => {
    try {
        // ?recent=1 => últimos leads (mostra se email_checkout está sendo gravado)
        if (String(req.query.recent || '') === '1') {
            const instaR = await pool.query(
                `SELECT email, email_checkout, created_at FROM insta_stalker_leads
                  ORDER BY created_at DESC LIMIT 12`);
            const leadsR = await pool.query(
                `SELECT email, email_checkout, created_at FROM leads
                  ORDER BY created_at DESC LIMIT 12`);
            const instaCnt = await pool.query(
                `SELECT COUNT(*)::int AS c FROM insta_stalker_leads WHERE email_checkout IS NOT NULL`);
            const leadsCnt = await pool.query(
                `SELECT COUNT(*)::int AS c FROM leads WHERE email_checkout IS NOT NULL`);
            return res.json({
                counts: { insta_with_checkout: instaCnt.rows[0].c, leads_with_checkout: leadsCnt.rows[0].c },
                recent_insta: instaR.rows, recent_leads: leadsR.rows
            });
        }
        const email = String(req.query.email || '').trim();
        if (!email) return res.status(400).json({ error: 'email query param required' });
        const insta = await pool.query(
            `SELECT email, email_checkout, created_at FROM insta_stalker_leads
              WHERE LOWER(email) = LOWER($1) OR LOWER(email_checkout) = LOWER($1)
              ORDER BY created_at DESC LIMIT 5`, [email]);
        const leads = await pool.query(
            `SELECT email, email_checkout, created_at FROM leads
              WHERE LOWER(email) = LOWER($1) OR LOWER(email_checkout) = LOWER($1)
              ORDER BY created_at DESC LIMIT 5`, [email]);
        const tx = await pool.query(
            `SELECT transaction_id, email, product, value, status, created_at FROM transactions
              WHERE LOWER(email) = LOWER($1)
              ORDER BY created_at DESC LIMIT 5`, [email]);
        res.json({ query: email, insta_stalker_leads: insta.rows, leads: leads.rows, transactions: tx.rows });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

router.get('/api/admin/debug/refund-check', authenticateToken, async (req, res) => {
    try {
        const txRefunded = await pool.query(`
            SELECT transaction_id, email, name, product, value, status, monetizze_status, 
                   (created_at AT TIME ZONE 'America/Sao_Paulo')::date as date
            FROM transactions 
            WHERE status IN ('refunded', 'chargeback')
            ORDER BY created_at DESC
        `);
        
        const rrAll = await pool.query(`
            SELECT id, protocol, email, product, value, source, refund_type, transaction_id, funnel_language,
                   (created_at AT TIME ZONE 'America/Sao_Paulo')::date as date
            FROM refund_requests 
            WHERE source = 'monetizze'
            ORDER BY created_at DESC
        `);
        
        const missingEmails = ['keniachang85@gmail.com', 'solounalmaviviendo@gmail.com', 
                               'jennmccue71@gmail.com', 'rob.griffiths1_78@bigpond.com'];
        const checkMissing = await pool.query(`
            SELECT transaction_id, email, name, product, value, status, monetizze_status
            FROM transactions 
            WHERE LOWER(email) = ANY($1)
            ORDER BY created_at DESC
        `, [missingEmails]);
        
        const missingTxIds = ['55851833', '55844643', '55838428', '55838017', '55834038', '55834036'];
        const checkTxIds = await pool.query(`
            SELECT transaction_id, email, name, product, value, status, monetizze_status
            FROM transactions 
            WHERE transaction_id = ANY($1)
        `, [missingTxIds]);
        
        res.json({
            transactions_refunded_chargeback: txRefunded.rows,
            refund_requests_monetizze: rrAll.rows,
            missing_by_email: checkMissing.rows,
            missing_by_txid: checkTxIds.rows
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Refund status check - batch support (comma-separated IDs)
router.get('/api/admin/debug/refund-status/:ids', authenticateToken, async (req, res) => {
    try {
        const ids = req.params.ids.split(',').map(id => id.trim()).filter(Boolean);
        const results = [];

        for (const txId of ids) {
            const tx = await pool.query(
                `SELECT transaction_id, email, name, product, value, status, monetizze_status, 
                        funnel_language, funnel_source, created_at, updated_at,
                        raw_data->>'venda' as raw_venda
                 FROM transactions WHERE transaction_id = $1`, [txId]
            );

            const rr = await pool.query(
                `SELECT id, protocol, refund_type, status as rr_status, source, value, created_at
                 FROM refund_requests WHERE transaction_id = $1`, [txId]
            );

            const postback = await pool.query(
                `SELECT id, body, created_at FROM postback_logs 
                 WHERE body::text ILIKE $1 ORDER BY created_at DESC LIMIT 1`,
                [`%${txId}%`]
            );

            let rawStatus = null;
            if (tx.rows.length > 0 && tx.rows[0].raw_venda) {
                try {
                    const venda = JSON.parse(tx.rows[0].raw_venda);
                    rawStatus = venda.status || null;
                } catch (e) {}
            }

            results.push({
                transactionId: txId,
                inDatabase: tx.rows.length > 0,
                transaction: tx.rows[0] || null,
                rawVendaStatus: rawStatus,
                hasRefundRequest: rr.rows.length > 0,
                refundRequest: rr.rows[0] || null,
                hasPostbackLog: postback.rows.length > 0,
                statusSummary: tx.rows.length > 0
                    ? `DB: ${tx.rows[0].status} | Monetizze: ${tx.rows[0].monetizze_status} | Raw: ${rawStatus || 'N/A'}`
                    : 'NOT FOUND in database'
            });
        }

        res.json({ count: results.length, results });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Force-update transaction status (for chargebacks/refunds not reflected by API)
router.post('/api/admin/debug/force-refund-status', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { updates } = req.body;
        if (!updates || !Array.isArray(updates) || updates.length === 0) {
            return res.status(400).json({ error: 'updates array required: [{transactionId, newStatus}]' });
        }

        const results = [];
        for (const { transactionId, newStatus } of updates) {
            if (!['refunded', 'chargeback'].includes(newStatus)) {
                results.push({ transactionId, success: false, error: 'Invalid status. Use refunded or chargeback' });
                continue;
            }

            const tx = await pool.query('SELECT * FROM transactions WHERE transaction_id = $1', [transactionId]);
            if (tx.rows.length === 0) {
                results.push({ transactionId, success: false, error: 'Transaction not found' });
                continue;
            }

            const oldStatus = tx.rows[0].status;
            const monetizzeCode = newStatus === 'chargeback' ? '8' : '4';

            await pool.query(
                `UPDATE transactions SET status = $1, monetizze_status = $2, updated_at = NOW() WHERE transaction_id = $3`,
                [newStatus, monetizzeCode, transactionId]
            );

            // Create refund_request if missing
            let refundCreated = false;
            const existing = await pool.query('SELECT id FROM refund_requests WHERE transaction_id = $1', [transactionId]);
            if (existing.rows.length === 0) {
                const t = tx.rows[0];
                const protocol = `MON-${transactionId.substring(0, 12).toUpperCase()}`;
                const refundType = newStatus === 'chargeback' ? 'chargeback' : 'refund';
                const pLower = (t.product || '').toLowerCase();
                const lang = t.funnel_language || (pLower.includes('espanhol') || pLower.includes('recuperaci') || pLower.includes('infidelidad') ? 'es' : 'en');
                await pool.query(`
                    INSERT INTO refund_requests (protocol, full_name, email, phone, product, reason, status, source, refund_type, transaction_id, value, funnel_language, created_at)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (protocol) DO NOTHING
                `, [protocol, t.name || 'N/A', t.email, t.phone || null, t.product,
                    refundType === 'chargeback' ? 'Chargeback - Disputa de cartão' : 'Reembolso via Monetizze',
                    'approved', 'monetizze', refundType, transactionId, parseFloat(t.value) || 0, lang, t.created_at || new Date()]);
                refundCreated = true;
            }

            results.push({ transactionId, success: true, oldStatus, newStatus, refundCreated });
            console.log(`Force status: ${transactionId} ${oldStatus} → ${newStatus}`);
        }

        res.json({ total: results.length, updated: results.filter(r => r.success).length, results });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Fetch transaction(s) from Monetizze API by ID and import into database
router.post('/api/admin/debug/fetch-monetizze-transaction', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { transactionIds } = req.body;
        if (!transactionIds || !Array.isArray(transactionIds) || transactionIds.length === 0) {
            return res.status(400).json({ error: 'transactionIds array required' });
        }

        let monetizzeToken;
        try {
            monetizzeToken = await getMonetizzeToken();
        } catch (e) {
            return res.status(500).json({ error: 'Monetizze auth failed: ' + e.message });
        }

        const results = [];
        const spanishCodes = ['349260', '349261', '349266', '349267', '338375', '341452', '341453', '341454', '353040', '353042', '353043', '353044'];
        const affiliateCodes = ['330254', '341443', '341444', '341448', '338375', '341452', '341453', '341454'];
        const statusMap = {
            '1': 'pending_payment', '2': 'approved', '3': 'cancelled',
            '4': 'refunded', '5': 'blocked', '6': 'approved',
            '7': 'abandoned_checkout', '8': 'chargeback', '9': 'chargeback'
        };

        for (const txId of transactionIds) {
            try {
                const url = `https://api.monetizze.com.br/2.1/transactions?codigo=${txId}`;
                const response = await fetch(url, {
                    method: 'GET',
                    headers: { 'TOKEN': monetizzeToken, 'Accept': 'application/json' }
                });

                if (!response.ok) {
                    results.push({ transactionId: txId, success: false, error: `API returned ${response.status}` });
                    continue;
                }

                const data = await response.json();
                let items = Array.isArray(data) ? data : (data.dados || data.vendas || []);
                if (!Array.isArray(items)) items = [items];

                if (items.length === 0) {
                    results.push({ transactionId: txId, success: false, error: 'Not found in Monetizze API' });
                    continue;
                }

                const item = items[0];
                const vendaData = item.venda || item;
                const compradorData = item.comprador || {};
                const produtoData = item.produto || {};
                const tipoEvento = item.tipoEvento || {};

                const transactionId = String(vendaData.codigo || txId);
                const email = compradorData.email || '';
                const phone = compradorData.telefone || '';
                const name = compradorData.nome || '';
                const productName = (produtoData.nome || '').trim();
                const productCode = String(produtoData.codigo || '');
                const value = vendaData.comissao || vendaData.valorRecebido || vendaData.valor || '0';
                const statusCode = String(tipoEvento.codigo || vendaData.statusCodigo || '2');
                const vendaStatus = (vendaData.status || '').toLowerCase();
                const eventoDesc = (tipoEvento.descricao || '').toLowerCase();

                let mappedStatus = statusMap[statusCode] || 'approved';
                if (vendaStatus.includes('chargeback') || eventoDesc.includes('chargeback') || eventoDesc.includes('disputa')) {
                    mappedStatus = 'chargeback';
                } else if (vendaStatus.includes('devolvida') || vendaStatus.includes('reembolso') || eventoDesc.includes('reembolso')) {
                    mappedStatus = 'refunded';
                }

                const pLower = productName.toLowerCase();
                const funnelLanguage = spanishCodes.includes(productCode) || pLower.includes('espanhol') || pLower.includes('español') || pLower.includes('recuperaci') || pLower.includes('infidelidad') ? 'es' : 'en';
                const funnelSource = affiliateCodes.includes(productCode) ? 'affiliate' : 'main';

                const saleDateStr = vendaData.dataInicio || vendaData.dataFinalizada || null;
                const saleDate = saleDateStr ? parseMonetizzeDate(saleDateStr) : new Date();

                // Upsert transaction
                await pool.query(`
                    INSERT INTO transactions (transaction_id, email, phone, name, product, value, monetizze_status, status, raw_data, funnel_language, funnel_source, created_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, NOW()))
                    ON CONFLICT (transaction_id) DO UPDATE SET
                        monetizze_status = $7,
                        status = CASE 
                            WHEN $8 IN ('refunded', 'chargeback') THEN $8
                            WHEN transactions.status IN ('refunded', 'chargeback') THEN transactions.status
                            ELSE $8
                        END,
                        value = $6, raw_data = $9, updated_at = NOW()
                `, [transactionId, email, phone, name, productName, value, statusCode, mappedStatus, JSON.stringify(item), funnelLanguage, funnelSource, saleDate]);

                // Create refund_request if needed
                let refundCreated = false;
                if (mappedStatus === 'refunded' || mappedStatus === 'chargeback') {
                    const existing = await pool.query('SELECT id FROM refund_requests WHERE transaction_id = $1', [transactionId]);
                    if (existing.rows.length === 0) {
                        const protocol = `MON-${transactionId.substring(0, 12).toUpperCase()}`;
                        const refundType = mappedStatus === 'chargeback' ? 'chargeback' : 'refund';
                        await pool.query(`
                            INSERT INTO refund_requests (protocol, full_name, email, phone, product, reason, status, source, refund_type, transaction_id, value, funnel_language, created_at)
                            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
                            ON CONFLICT (protocol) DO NOTHING
                        `, [protocol, name || 'N/A', email, phone || null, productName,
                            refundType === 'chargeback' ? 'Chargeback - Disputa' : 'Reembolso via Monetizze',
                            'approved', 'monetizze', refundType, transactionId, parseFloat(value) || 0, funnelLanguage, saleDate]);
                        refundCreated = true;
                    }
                }

                results.push({
                    transactionId, success: true, email, name, product: productName,
                    value, statusCode, mappedStatus, vendaStatus: vendaData.status,
                    eventoDescricao: tipoEvento.descricao, funnelLanguage, refundCreated
                });
            } catch (itemErr) {
                results.push({ transactionId: txId, success: false, error: itemErr.message });
            }
        }

        res.json({ total: results.length, imported: results.filter(r => r.success).length, results });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.get('/api/admin/debug/sales-count', authenticateToken, async (req, res) => {
    try {
        const total = await pool.query(`SELECT COUNT(*) as count FROM transactions`);
        const approved = await pool.query(`SELECT COUNT(*) as count FROM transactions WHERE status = 'approved'`);
        const byStatus = await pool.query(`SELECT status, COUNT(*) as count FROM transactions GROUP BY status ORDER BY count DESC`);
        const byDate = await pool.query(`
            SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date as date, COUNT(*) as total, 
                   SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved
            FROM transactions 
            GROUP BY (created_at AT TIME ZONE 'America/Sao_Paulo')::date 
            ORDER BY date DESC 
            LIMIT 10
        `);
        
        const cancelledTotal = await pool.query(`
            SELECT COUNT(*) as total_rows, COUNT(DISTINCT transaction_id) as unique_tx
            FROM transactions 
            WHERE status IN ('cancelled', 'pending_payment', 'blocked', 'refused', 'rejected', 'waiting_payment')
        `);
        
        const cancelledToday = await pool.query(`
            SELECT transaction_id, email, product, value, status, created_at
            FROM transactions 
            WHERE status IN ('cancelled', 'pending_payment', 'blocked', 'refused', 'rejected', 'waiting_payment')
            AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
            ORDER BY created_at DESC
        `);
        
        res.json({
            totalTransactions: parseInt(total.rows[0].count),
            approvedTransactions: parseInt(approved.rows[0].count),
            byStatus: byStatus.rows,
            byDate: byDate.rows,
            cancelledDebug: {
                totalRows: parseInt(cancelledTotal.rows[0].total_rows),
                uniqueTransactions: parseInt(cancelledTotal.rows[0].unique_tx),
                todayTransactions: cancelledToday.rows
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Debug endpoint to see recent postbacks (memory + DB)
router.get('/api/admin/debug/postbacks', authenticateToken, requireAdmin, async (req, res) => {
    const postbacksWithValueInfo = recentPostbacks.map(p => {
        const venda = p.body?.venda || {};
        return {
            timestamp: p.timestamp,
            chave_unica: p.body?.chave_unica || venda.codigo,
            status: p.body?.tipoEvento?.codigo,
            produto: p.body?.produto?.nome,
            valores: {
                'body.comissao': p.body?.comissao || 'N/A',
                'venda.comissao': venda.comissao || 'N/A',
                'venda.valorLiquido': venda.valorLiquido || 'N/A',
                'venda.valorRecebido': venda.valorRecebido || 'N/A',
                'venda.valor': venda.valor || 'N/A',
                'body.valor': p.body?.valor || 'N/A'
            },
            comprador: p.body?.comprador?.email,
            hasDotKeys: p.hasDotKeys
        };
    });
    
    let dbLogs = [];
    try {
        const dbResult = await pool.query(`
            SELECT id, content_type, body, created_at 
            FROM postback_logs 
            ORDER BY created_at DESC 
            LIMIT 30
        `);
        dbLogs = dbResult.rows;
    } catch (err) {
        dbLogs = [{ error: err.message }];
    }
    
    let recentTx = [];
    try {
        const txResult = await pool.query(`
            SELECT transaction_id, email, product, value, status, monetizze_status, created_at 
            FROM transactions 
            ORDER BY created_at DESC 
            LIMIT 10
        `);
        recentTx = txResult.rows;
    } catch (err) {
        recentTx = [{ error: err.message }];
    }
    
    res.json({
        memoryCount: recentPostbacks.length,
        dbLogCount: dbLogs.length,
        info: 'Memory postbacks are lost on server restart. DB logs persist. Check if Monetizze is sending postbacks to the correct URL.',
        expectedUrl: 'https://go.zappdetect.com/api/postback/monetizze',
        alternateUrl: 'https://painel.xaimonitor.com/api/postback/monetizze',
        postbacks: postbacksWithValueInfo,
        dbLogs,
        recentTransactions: recentTx,
        fullPostbacks: recentPostbacks
    });
});

// Debug endpoint to search for a specific transaction
router.get('/api/admin/debug/transaction/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        
        const result = await pool.query(`
            SELECT * FROM transactions 
            WHERE transaction_id ILIKE $1 
               OR transaction_id ILIKE $2
            ORDER BY created_at DESC
            LIMIT 10
        `, [`%${id}%`, id]);
        
        const logsResult = await pool.query(`
            SELECT id, content_type, body, created_at 
            FROM postback_logs 
            WHERE body::text ILIKE $1
            ORDER BY created_at DESC
            LIMIT 10
        `, [`%${id}%`]);
        
        res.json({
            searchId: id,
            foundTransactions: result.rows.length,
            transactions: result.rows,
            foundInPostbackLogs: logsResult.rows.length,
            postbackLogs: logsResult.rows
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Debug endpoint to search transactions by email
router.get('/api/admin/debug/transactions-by-email/:email', authenticateToken, async (req, res) => {
    try {
        const { email } = req.params;
        
        const transactions = await pool.query(`
            SELECT id, transaction_id, product, value, status, monetizze_status, 
                   funnel_language, funnel_source, email, phone, created_at, updated_at,
                   raw_data
            FROM transactions 
            WHERE LOWER(email) = LOWER($1)
            ORDER BY created_at DESC
        `, [email]);
        
        const lead = await pool.query(`
            SELECT id, email, name, status, total_spent, products_purchased, 
                   first_purchase_at, last_purchase_at, visitor_id
            FROM leads 
            WHERE LOWER(email) = LOWER($1)
            LIMIT 1
        `, [email]);
        
        const approvedTransactions = transactions.rows.filter(t => t.status === 'approved');
        const calculatedTotal = approvedTransactions.reduce((sum, t) => sum + parseFloat(t.value || 0), 0);
        
        res.json({
            email: email,
            foundTransactions: transactions.rows.length,
            approvedCount: approvedTransactions.length,
            transactions: transactions.rows,
            lead: lead.rows[0] || null,
            analysis: {
                leadTotalSpent: lead.rows[0]?.total_spent || 0,
                calculatedTotalFromTransactions: calculatedTotal,
                mismatch: lead.rows[0] ? (parseFloat(lead.rows[0].total_spent || 0) !== calculatedTotal) : false,
                suggestedFix: lead.rows[0] && (parseFloat(lead.rows[0].total_spent || 0) !== calculatedTotal) 
                    ? `UPDATE leads SET total_spent = ${calculatedTotal} WHERE LOWER(email) = LOWER('${email}')`
                    : null
            }
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// Fix transaction status endpoint
router.post('/api/admin/fix-transaction/:transactionId', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { transactionId } = req.params;
        const { newStatus, syncFromMonetizze } = req.body;
        
        if (!newStatus && !syncFromMonetizze) {
            return res.status(400).json({ error: 'Provide newStatus or set syncFromMonetizze: true' });
        }
        
        const txResult = await pool.query(`
            SELECT * FROM transactions WHERE transaction_id = $1
        `, [transactionId]);
        
        if (txResult.rows.length === 0) {
            return res.status(404).json({ error: 'Transaction not found' });
        }
        
        const tx = txResult.rows[0];
        const oldStatus = tx.status;
        
        const validStatuses = ['approved', 'pending_payment', 'cancelled', 'refunded', 'chargeback', 'abandoned_checkout'];
        if (!validStatuses.includes(newStatus)) {
            return res.status(400).json({ error: `Invalid status. Use: ${validStatuses.join(', ')}` });
        }
        
        await pool.query(`
            UPDATE transactions 
            SET status = $1, updated_at = NOW()
            WHERE transaction_id = $2
        `, [newStatus, transactionId]);
        
        if (tx.email) {
            const approvedSum = await pool.query(`
                SELECT COALESCE(SUM(CAST(value AS DECIMAL)), 0) as total
                FROM transactions 
                WHERE LOWER(email) = LOWER($1) AND status = 'approved'
            `, [tx.email]);
            
            await pool.query(`
                UPDATE leads 
                SET total_spent = $1, updated_at = NOW()
                WHERE LOWER(email) = LOWER($2)
            `, [approvedSum.rows[0].total, tx.email]);
        }
        
        res.json({
            success: true,
            transactionId,
            oldStatus,
            newStatus,
            message: `Transaction ${transactionId} updated from ${oldStatus} to ${newStatus}`
        });
        
    } catch (error) {
        console.error('Error fixing transaction:', error);
        res.status(500).json({ error: error.message });
    }
});

// Test Monetizze API connectivity (debug endpoint)
router.get('/api/admin/test-monetizze-api', authenticateToken, requireAdmin, async (req, res) => {
    const consumerKey = process.env.MONETIZZE_CONSUMER_KEY;
    const results = { tests: [], consumerKeyPresent: !!consumerKey, keyLength: consumerKey?.length };
    
    if (!consumerKey) {
        return res.json({ error: 'MONETIZZE_CONSUMER_KEY not configured', results });
    }
    
    // Step 1: Try to get auth token
    let monetizzeToken = null;
    try {
        console.log('Step 1: Getting auth token...');
        const authResponse = await fetch('https://api.monetizze.com.br/2.1/token', {
            method: 'GET',
            headers: {
                'X_CONSUMER_KEY': consumerKey,
                'Accept': 'application/json'
            }
        });
        const authText = await authResponse.text();
        results.tests.push({
            name: 'Step 1: GET /token (X_CONSUMER_KEY header)',
            status: authResponse.status,
            ok: authResponse.ok,
            body: authText.substring(0, 500)
        });
        
        if (authResponse.ok) {
            try {
                const authData = JSON.parse(authText);
                monetizzeToken = authData.token;
                results.tokenObtained = true;
                results.tokenPreview = monetizzeToken ? monetizzeToken.substring(0, 20) + '...' : 'null';
            } catch (e) {
                results.tokenObtained = false;
            }
        }
    } catch (err) {
        results.tests.push({ name: 'Step 1: GET /token', error: err.message });
    }
    
    // Step 2: If we got a token, try to query transactions
    if (monetizzeToken) {
        try {
            console.log('Step 2: Querying transactions with token...');
            const txResponse = await fetch('https://api.monetizze.com.br/2.1/transactions', {
                method: 'GET',
                headers: {
                    'TOKEN': monetizzeToken,
                    'Accept': 'application/json'
                }
            });
            const txText = await txResponse.text();
            results.tests.push({
                name: 'Step 2: GET /transactions (TOKEN header)',
                status: txResponse.status,
                ok: txResponse.ok,
                body: txText.substring(0, 1000)
            });
        } catch (err) {
            results.tests.push({ name: 'Step 2: GET /transactions', error: err.message });
        }
    }
    
    res.json(results);
});

// ==================== SYNC MONETIZZE ====================

router.post('/api/admin/sync-monetizze', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { startDate, endDate, productCodes } = req.body;
        
        const consumerKey = process.env.MONETIZZE_CONSUMER_KEY;
        
        if (!consumerKey) {
            return res.status(500).json({ 
                error: 'Monetizze API credentials not configured',
                message: 'Configure MONETIZZE_CONSUMER_KEY in environment variables'
            });
        }
        
        console.log('🔄 Starting manual Monetizze sync...');
        console.log('📅 Date range:', startDate || 'today', 'to', endDate || 'today');
        
        let monetizzeToken;
        try {
            monetizzeToken = await getMonetizzeToken();
        } catch (authError) {
            console.error('❌ Monetizze authentication failed:', authError.message);
            return res.status(200).json({ 
                success: false,
                error: 'Monetizze authentication failed',
                details: authError.message,
                hint: 'Verifique se a MONETIZZE_CONSUMER_KEY está correta no Railway.'
            });
        }
        
        const params = new URLSearchParams();
        if (startDate) params.append('date_min', `${startDate} 00:00:00`);
        if (endDate) params.append('date_max', `${endDate} 23:59:59`);
        ['1','2','3','4','5','6','8','9'].forEach(s => params.append('status[]', s));
        // No product filter on API level - filter at processing level instead
        // This ensures refunds/chargebacks for ALL products are captured
        
        const txUrl = `https://api.monetizze.com.br/2.1/transactions?${params.toString()}`;
        console.log('🌐 Fetching transactions from Monetizze API 2.1:', txUrl);
        
        const response = await fetch(txUrl, {
            method: 'GET',
            headers: {
                'TOKEN': monetizzeToken,
                'Accept': 'application/json'
            }
        });
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error('❌ Monetizze API error:', response.status, errorText);
            
            let errorDetails = errorText;
            try {
                const errorJson = JSON.parse(errorText);
                errorDetails = errorJson.message || errorJson.error || errorText;
            } catch (e) {}
            
            return res.status(200).json({ 
                success: false,
                error: 'Monetizze API request failed',
                status: response.status,
                details: errorDetails,
                hint: response.status === 403 ? 'Token expirado. Tente novamente.' : 'Erro na API da Monetizze.'
            });
        }
        
        const data = await response.json();
        
        console.log('📦 Response type:', typeof data);
        console.log('📦 Is array:', Array.isArray(data));
        if (!Array.isArray(data)) {
            console.log('📦 Response keys:', Object.keys(data));
            console.log('📦 Status field:', data.status);
            console.log('📦 Pagination:', data.pagina, '/', data.paginas, 'registros:', data.registros);
        }
        
        let salesArray = [];
        if (Array.isArray(data)) {
            salesArray = data;
        } else if (Array.isArray(data.dados)) {
            salesArray = data.dados;
        } else if (Array.isArray(data.vendas)) {
            salesArray = data.vendas;
        } else if (Array.isArray(data.recordset)) {
            salesArray = data.recordset;
        }
        
        console.log(`📦 First page: ${salesArray.length} transactions`);
        console.log(`📄 API pagination info - pagina: ${data.pagina}, paginas: ${data.paginas}, registros: ${data.registros}`);
        
        const totalPages = data.paginas || 0;
        const totalRecords = data.registros || salesArray.length;
        
        if (totalPages > 1) {
            console.log(`📄 Pagination detected: ${totalPages} pages, ${totalRecords} total records`);
            for (let page = 2; page <= Math.min(totalPages, 50); page++) {
                try {
                    console.log(`📄 Fetching page ${page}/${totalPages}...`);
                    const pageParams = new URLSearchParams(params.toString());
                    pageParams.set('pagina', String(page));
                    
                    const pageResponse = await fetch(`https://api.monetizze.com.br/2.1/transactions?${pageParams.toString()}`, {
                        method: 'GET',
                        headers: {
                            'TOKEN': monetizzeToken,
                            'Accept': 'application/json'
                        }
                    });
                    
                    if (pageResponse.ok) {
                        const pageData = await pageResponse.json();
                        const pageItems = pageData.dados || pageData.vendas || [];
                        salesArray = salesArray.concat(pageItems);
                        console.log(`📄 Page ${page}: ${pageItems.length} transactions (total: ${salesArray.length})`);
                        if (pageItems.length === 0) break;
                    }
                } catch (pageError) {
                    console.error(`❌ Error fetching page ${page}:`, pageError.message);
                }
            }
        } else if (salesArray.length >= 100 && totalPages === 0) {
            console.log(`⚠️ Got ${salesArray.length} items but no pagination info. Probing for more pages...`);
            for (let page = 2; page <= 15; page++) {
                try {
                    const pageParams = new URLSearchParams(params.toString());
                    pageParams.set('pagina', String(page));
                    const pageResponse = await fetch(`https://api.monetizze.com.br/2.1/transactions?${pageParams.toString()}`, {
                        method: 'GET',
                        headers: { 'TOKEN': monetizzeToken, 'Accept': 'application/json' }
                    });
                    if (pageResponse.ok) {
                        const pageData = await pageResponse.json();
                        const pageItems = pageData.dados || pageData.vendas || [];
                        if (pageItems.length === 0) {
                            console.log(`📄 Page ${page}: empty - pagination complete`);
                            break;
                        }
                        salesArray = salesArray.concat(pageItems);
                        console.log(`📄 Page ${page}: ${pageItems.length} items (total: ${salesArray.length})`);
                    } else {
                        console.log(`📄 Page ${page}: HTTP ${pageResponse.status} - stopping pagination`);
                        break;
                    }
                } catch (pageError) {
                    console.error(`❌ Page ${page} error:`, pageError.message);
                    break;
                }
            }
        }
        
        console.log(`📦 Total transactions fetched: ${salesArray.length}`);
        
        if (salesArray.length === 0) {
            return res.json({
                success: true,
                message: 'No sales found for the specified period',
                synced: 0,
                skipped: 0,
                total: 0,
                responseKeys: Object.keys(data),
                rawPreview: JSON.stringify(data).substring(0, 500)
            });
        }
        
        let synced = 0;
        let skipped = 0;
        let errors = [];
        
        for (const item of salesArray) {
            try {
                const vendaData = item.venda || item;
                const produtoData = item.produto || {};
                const compradorData = item.comprador || {};
                const tipoEvento = item.tipoEvento || {};
                
                const transactionId = vendaData.codigo || item.codigo_venda || item.chave_unica;
                const email = compradorData.email || vendaData.email;
                const phone = compradorData.telefone || vendaData.telefone;
                const name = compradorData.nome || vendaData.nome;
                const productName = produtoData.nome || vendaData.produto_nome;
                const productCode = produtoData.codigo || vendaData.produto_codigo;
                
                const value = vendaData.valor || vendaData.valorRecebido || vendaData.comissao;
                const status = vendaData.status || tipoEvento.descricao;
                const statusCode = String(tipoEvento.codigo || item.codigo_status || '2');
                
                console.log(`📋 Processing sale: ID=${transactionId}, Product=${productName} (${productCode}), Value=${value}, Status=${status} (${statusCode})`);
                
                const validProductCodesInner = [
                    '341972', '349241', '349242', '349243',
                    '330254', '341443', '341444', '341448',
                    '349260', '349261', '349266', '349267',
                    '338375', '341452', '341453', '341454',
                    // MZ line (added 2026-04-24)
                    '353034', '353035', '353037', '353038',
                    '353040', '353042', '353043', '353044'
                ];
                const isRefundOrChargeback = ['4','8','9'].includes(statusCode);
                if (productCode && !validProductCodesInner.includes(String(productCode)) && !isRefundOrChargeback) {
                    console.log(`⏭️ Skipping product not in our funnel: ${productCode} - ${productName}`);
                    skipped++;
                    continue;
                }
                
                const saleDateStr = vendaData.dataInicio || vendaData.dataFinalizada || vendaData.dataVenda || vendaData.data || null;
                const saleDate = parseMonetizzeDate(saleDateStr);
                
                const spanishCodes = ['349260', '349261', '349266', '349267', '338375', '341452', '341453', '341454', '353040', '353042', '353043', '353044'];
                const affiliateCodes = ['330254', '341443', '341444', '341448', '338375', '341452', '341453', '341454'];
                
                const pNameLower = (productName || '').toLowerCase();
                let funnelLanguage = spanishCodes.includes(String(productCode)) || pNameLower.includes('espanhol') || pNameLower.includes('spanish') || pNameLower.includes('español') || pNameLower.includes('recuperaci') || pNameLower.includes('infidelidad') ? 'es' : 'en';
                const funnelSource = affiliateCodes.includes(String(productCode)) ? 'affiliate' : 'main';
                
                const statusMap = {
                    '1': 'pending_payment',
                    '2': 'approved',
                    '3': 'cancelled',
                    '4': 'refunded',
                    '5': 'blocked',
                    '6': 'approved',
                    '7': 'abandoned_checkout',
                    '8': 'chargeback',
                    '9': 'chargeback'
                };
                let mappedStatus = statusMap[String(statusCode)] || 'approved';
                
                const dataFinalizada = vendaData.dataFinalizada || '';
                const isFinalized = dataFinalizada && 
                                   dataFinalizada !== '0000-00-00 00:00:00' && 
                                   dataFinalizada !== '0000-00-00' &&
                                   !dataFinalizada.startsWith('0000-00-00');
                
                const vendaStatus = (vendaData.status || '').toLowerCase();
                const eventoDesc = (tipoEvento.descricao || '').toLowerCase();
                const combinedStatus = `${vendaStatus} ${eventoDesc}`;
                
                const statusCodeIsRefund = (statusCode === '4' || statusCode === '8' || statusCode === '9');
                
                if (combinedStatus.includes('chargeback') || combinedStatus.includes('disputa') || combinedStatus.includes('contestação') || combinedStatus.includes('contestacao')) {
                    mappedStatus = 'chargeback';
                } else if (combinedStatus.includes('devolvida') || combinedStatus.includes('reembolso') || combinedStatus.includes('reembolsada') || combinedStatus.includes('refund')) {
                    mappedStatus = 'refunded';
                } else if (statusCodeIsRefund) {
                    console.log(`🔒 Preserving ${mappedStatus} from statusCode=${statusCode} (vendaStatus: "${vendaData.status}")`);
                } else if (vendaStatus.includes('cancelada') || vendaStatus.includes('cancel')) {
                    mappedStatus = 'cancelled';
                } else if (vendaStatus.includes('aguardando') || vendaStatus.includes('pending')) {
                    mappedStatus = 'pending_payment';
                } else if (vendaStatus.includes('finalizada') || vendaStatus.includes('aprovada')) {
                    mappedStatus = 'approved';
                    if (!isFinalized) {
                        console.log(`⚠️ REPROCESS: vendaStatus says "${vendaData.status}" but dataFinalizada invalid - trusting as approved`);
                    }
                } else if (statusCode === '2' || statusCode === '6') {
                    mappedStatus = 'approved';
                    if (!isFinalized) {
                        console.log(`⚠️ REPROCESS: statusCode=${statusCode} (approved) but dataFinalizada invalid - trusting statusCode`);
                    }
                }
                
                if (!email || !transactionId) {
                    console.log(`⚠️ Skipping sale without email or ID:`, transactionId);
                    skipped++;
                    continue;
                }
                
                await pool.query(`
                    INSERT INTO transactions (
                        transaction_id, email, phone, name, product, value, 
                        monetizze_status, status, raw_data, funnel_language, funnel_source, created_at
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, NOW()))
                    ON CONFLICT (transaction_id) 
                    DO UPDATE SET 
                        monetizze_status = $7,
                        status = $8,
                        raw_data = $9,
                        funnel_language = $10,
                        funnel_source = $11,
                        updated_at = NOW()
                `, [
                    transactionId, email, phone, name, productName, value,
                    String(statusCode), mappedStatus, JSON.stringify(item),
                    funnelLanguage, funnelSource, saleDate
                ]);
                
                if (mappedStatus === 'refunded' || mappedStatus === 'chargeback') {
                    try {
                        const refundProtocol = `MON-${String(transactionId).substring(0, 12).toUpperCase()}`;
                        const refundType = mappedStatus === 'chargeback' ? 'chargeback' : 'refund';
                        
                        const existing = await pool.query(
                            'SELECT id FROM refund_requests WHERE transaction_id = $1',
                            [String(transactionId)]
                        );
                        
                        if (existing.rows.length === 0) {
                            await pool.query(`
                                INSERT INTO refund_requests (
                                    protocol, full_name, email, phone, product, reason, 
                                    status, source, refund_type, transaction_id, value, funnel_language, created_at
                                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, COALESCE($13, NOW()))
                            `, [
                                refundProtocol, name || 'N/A', email, phone || null, productName,
                                refundType === 'chargeback' ? 'Chargeback - Disputa de cartão' : 'Reembolso via Monetizze',
                                'approved', 'monetizze', refundType, String(transactionId),
                                parseFloat(value) || 0, funnelLanguage, saleDate
                            ]);
                            console.log(`📥 MANUAL SYNC: ${refundType.toUpperCase()} registered: ${refundProtocol} - ${email}`);
                        } else {
                            await pool.query(`
                                UPDATE refund_requests SET refund_type = $1, status = 'approved', updated_at = NOW()
                                WHERE transaction_id = $2 AND refund_type != $1
                            `, [refundType, String(transactionId)]);
                        }
                    } catch (refundError) {
                        console.error(`⚠️ Error registering refund_request during manual sync: ${refundError.message}`);
                    }
                }
                
                console.log(`✅ Synced: ${transactionId} - ${email} - ${productName}`);
                synced++;
                
            } catch (saleError) {
                console.error(`❌ Error processing sale:`, saleError.message);
                errors.push({ sale: item?.venda?.codigo || 'unknown', error: saleError.message });
                skipped++;
            }
        }
        
        console.log(`🎉 Sync complete: ${synced} synced, ${skipped} skipped`);
        
        res.json({
            success: true,
            message: 'Monetizze sync completed',
            synced,
            skipped,
            total: salesArray.length,
            errors: errors.length > 0 ? errors : undefined
        });
        
    } catch (error) {
        console.error('❌ Monetizze sync error:', error);
        res.status(500).json({ 
            error: 'Sync failed',
            message: error.message
        });
    }
});

// ==================== TEST POSTBACK ====================

router.post('/api/admin/test-postback', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { statusCode, email, language = 'en' } = req.body;
        const code = String(statusCode || '7');
        const validCodes = ['1', '2', '6', '7'];
        if (!validCodes.includes(code)) {
            return res.status(400).json({
                success: false,
                error: 'statusCode must be 1, 2, 6 or 7',
                mapping: { '1': 'InitiateCheckout (aguardando)', '2': 'Purchase (aprovada)', '6': 'Purchase (completa)', '7': 'InitiateCheckout (abandono)' }
            });
        }
        const testEmail = email || `test-postback-${Date.now()}@test.local`;
        const chave_unica = `test_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
        const funnelLanguage = (language === 'es' ? 'es' : 'en');

        let leadData = null;
        try {
            const leadResult = await pool.query(
                `SELECT ip_address, user_agent, fbc, fbp, country, country_code, city, state, name, target_gender, whatsapp, visitor_id 
                 FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                [testEmail]
            );
            if (leadResult.rows.length > 0) leadData = leadResult.rows[0];
        } catch (e) { /* ignore */ }

        const fbUserData = {
            email: testEmail,
            phone: leadData?.whatsapp || null,
            firstName: leadData?.name || 'Test',
            ip: leadData?.ip_address || null,
            userAgent: leadData?.user_agent || null,
            fbc: leadData?.fbc || null,
            fbp: leadData?.fbp || null,
            country: leadData?.country_code || null,
            city: leadData?.city || null,
            state: leadData?.state || null,
            gender: leadData?.target_gender || null,
            externalId: leadData?.visitor_id || null
        };
        const fbCustomData = {
            content_name: 'Test Product',
            content_ids: ['TEST'],
            content_type: 'product',
            value: funnelLanguage === 'es' ? 27 : 37,
            currency: 'USD',
            order_id: chave_unica,
            num_items: 1,
            customer_segmentation: 'new_customer_to_business'
        };
        const eventSourceUrl = funnelLanguage === 'es' ? 'https://espanhol.zappdetect.com/' : 'https://ingles.zappdetect.com/';
        const eventId = `test_${chave_unica}`;
        const testCode = funnelLanguage === 'es' ? (process.env.FB_TEST_CODE_ES || 'TEST96875') : (process.env.FB_TEST_CODE_EN || 'TEST23104');
        const capiOptions = { language: funnelLanguage, testEventCode: testCode };

        let eventSent = 'none';
        if (code === '7' || code === '1') {
            await sendToFacebookCAPI('InitiateCheckout', fbUserData, fbCustomData, eventSourceUrl, `${eventId}_checkout`, capiOptions);
            eventSent = 'InitiateCheckout';
        } else if (code === '2' || code === '6') {
            await sendToFacebookCAPI('Purchase', fbUserData, fbCustomData, eventSourceUrl, `${eventId}_purchase`, capiOptions);
            eventSent = 'Purchase';
        }

        return res.json({
            success: true,
            message: `Postback de teste processado. Evento enviado: ${eventSent}`,
            statusCode: code,
            eventSent,
            eventName: eventSent,
            testEventCode: capiOptions.testEventCode,
            hint: 'Verifique no Gerenciador de Eventos do Meta (Test Events) se o evento apareceu.'
        });
    } catch (error) {
        console.error('Test postback error:', error);
        return res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== DEBUG TRANSACTIONS & DIAGNOSTICS ====================

router.get('/api/admin/debug-transactions', authenticateToken, async (req, res) => {
    try {
        const { startDate, endDate } = req.query;
        
        let params = [];
        if (startDate && endDate) {
            params = [startDate, endDate];
        }
        
        const approved = await pool.query(`
            SELECT transaction_id, email, product, value, status, created_at,
                   (created_at AT TIME ZONE 'America/Sao_Paulo') as created_at_brazil
            FROM transactions 
            WHERE status = 'approved' ${startDate ? 'AND (created_at AT TIME ZONE \'America/Sao_Paulo\')::date >= $1::date AND (created_at AT TIME ZONE \'America/Sao_Paulo\')::date <= $2::date' : ''}
            ORDER BY created_at DESC
            LIMIT 50
        `, params);
        
        const sumResult = await pool.query(`
            SELECT 
                COUNT(*) as count,
                COALESCE(SUM(CAST(value AS DECIMAL)), 0) as total_value,
                COALESCE(SUM(CAST(value AS DECIMAL)), 0) as revenue
            FROM transactions 
            WHERE status = 'approved' ${startDate ? 'AND (created_at AT TIME ZONE \'America/Sao_Paulo\')::date >= $1::date AND (created_at AT TIME ZONE \'America/Sao_Paulo\')::date <= $2::date' : ''}
        `, params);
        
        const statuses = await pool.query(`
            SELECT status, COUNT(*) as count, COALESCE(SUM(CAST(value AS DECIMAL)), 0) as total
            FROM transactions
            GROUP BY status
        `);
        
        res.json({
            dateFilter: { startDate, endDate },
            summary: sumResult.rows[0],
            statusBreakdown: statuses.rows,
            recentApproved: approved.rows
        });
    } catch (error) {
        console.error('Debug transactions error:', error);
        res.status(500).json({ error: error.message });
    }
});

// DIAGNOSTIC: Complete panel health check
router.get('/api/admin/diagnostic', authenticateToken, async (req, res) => {
    try {
        const today = new Date().toISOString().split('T')[0];
        const brazilNow = `(NOW() AT TIME ZONE 'America/Sao_Paulo')`;
        const brazilToday = `(${brazilNow})::date`;
        
        const leadsTotal = await pool.query(`SELECT COUNT(*) as count FROM leads`);
        const leadsTodayBrazil = await pool.query(`
            SELECT COUNT(*) as count FROM leads 
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
        `);
        const leadsThisWeek = await pool.query(`
            SELECT COUNT(*) as count FROM leads 
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date >= (${brazilNow} - INTERVAL '7 days')::date
        `);
        
        const txTotal = await pool.query(`SELECT COUNT(*) as count FROM transactions`);
        const txApproved = await pool.query(`SELECT COUNT(*) as count FROM transactions WHERE status = 'approved'`);
        const txTodayBrazil = await pool.query(`
            SELECT COUNT(*) as count FROM transactions 
            WHERE status = 'approved' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
        `);
        const txRevenue = await pool.query(`
            SELECT COALESCE(SUM(CAST(value AS DECIMAL)), 0) as total FROM transactions WHERE status = 'approved'
        `);
        const txRevenueTodayBrazil = await pool.query(`
            SELECT COALESCE(SUM(CAST(value AS DECIMAL)), 0) as total FROM transactions 
            WHERE status = 'approved' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
        `);
        
        const txByStatus = await pool.query(`
            SELECT status, COUNT(*) as count, COALESCE(SUM(CAST(value AS DECIMAL)), 0) as value
            FROM transactions GROUP BY status ORDER BY count DESC
        `);
        
        const funnelTotal = await pool.query(`SELECT COUNT(*) as count FROM funnel_events`);
        const funnelTodayBrazil = await pool.query(`
            SELECT COUNT(*) as count FROM funnel_events 
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
        `);
        const funnelByEvent = await pool.query(`
            SELECT event, COUNT(*) as count FROM funnel_events 
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
            GROUP BY event ORDER BY count DESC
        `);
        const funnelLandingToday = await pool.query(`
            SELECT COUNT(DISTINCT visitor_id) as count FROM funnel_events 
            WHERE event = 'page_view_landing' AND (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
        `);
        
        const refundsTotal = await pool.query(`SELECT COUNT(*) as count FROM refund_requests`);
        const refundsTodayBrazil = await pool.query(`
            SELECT COUNT(*) as count FROM refund_requests 
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date = ${brazilToday}
        `);
        
        const serverTime = await pool.query(`SELECT NOW() as utc, NOW() AT TIME ZONE 'America/Sao_Paulo' as brazil`);
        
        const recentTx = await pool.query(`
            SELECT transaction_id, email, status, value, 
                   created_at as utc_time,
                   (created_at AT TIME ZONE 'America/Sao_Paulo') as brazil_time,
                   (created_at AT TIME ZONE 'America/Sao_Paulo')::date as brazil_date
            FROM transactions ORDER BY created_at DESC LIMIT 5
        `);
        
        const recentLeads = await pool.query(`
            SELECT id, email, 
                   created_at as utc_time,
                   (created_at AT TIME ZONE 'America/Sao_Paulo') as brazil_time,
                   (created_at AT TIME ZONE 'America/Sao_Paulo')::date as brazil_date
            FROM leads ORDER BY created_at DESC LIMIT 5
        `);
        
        res.json({
            serverInfo: {
                utcTime: serverTime.rows[0].utc,
                brazilTime: serverTime.rows[0].brazil,
                todayBrazil: today
            },
            leads: {
                total: parseInt(leadsTotal.rows[0].count),
                todayBrazil: parseInt(leadsTodayBrazil.rows[0].count),
                thisWeek: parseInt(leadsThisWeek.rows[0].count),
                recent: recentLeads.rows
            },
            transactions: {
                total: parseInt(txTotal.rows[0].count),
                approved: parseInt(txApproved.rows[0].count),
                todayApproved: parseInt(txTodayBrazil.rows[0].count),
                totalRevenue: parseFloat(txRevenue.rows[0].total),
                todayRevenue: parseFloat(txRevenueTodayBrazil.rows[0].total),
                byStatus: txByStatus.rows,
                recent: recentTx.rows
            },
            funnel: {
                totalEvents: parseInt(funnelTotal.rows[0].count),
                todayEvents: parseInt(funnelTodayBrazil.rows[0].count),
                todayLandingVisitors: parseInt(funnelLandingToday.rows[0].count),
                todayByEvent: funnelByEvent.rows
            },
            refunds: {
                total: parseInt(refundsTotal.rows[0].count),
                today: parseInt(refundsTodayBrazil.rows[0].count)
            },
            consistency: {
                message: 'Compare these numbers with what the panel shows. They should match.',
                tips: [
                    'If leads.todayBrazil != panel leads today, timezone issue remains',
                    'If transactions.todayApproved != panel sales today, timezone issue remains',
                    'If funnel.todayLandingVisitors is way higher than leads, check for old/test data'
                ]
            }
        });
    } catch (error) {
        console.error('Diagnostic error:', error);
        res.status(500).json({ error: error.message });
    }
});

// DATA CLEANUP: Find corrupted data
router.get('/api/admin/diagnostic/corrupted', authenticateToken, async (req, res) => {
    try {
        const issues = [];
        
        const futureTx = await pool.query(`
            SELECT transaction_id, email, status, value, created_at,
                   (created_at AT TIME ZONE 'America/Sao_Paulo') as brazil_time
            FROM transactions 
            WHERE created_at > NOW() + INTERVAL '1 day'
            ORDER BY created_at DESC
        `);
        
        if (futureTx.rows.length > 0) {
            issues.push({
                type: 'transactions_future_dates',
                severity: 'high',
                count: futureTx.rows.length,
                description: 'Transações com datas no futuro (corrompidas)',
                data: futureTx.rows,
                fix_action: 'delete_or_fix_date'
            });
        }
        
        const invalidIdTx = await pool.query(`
            SELECT transaction_id, email, status, value, created_at
            FROM transactions 
            WHERE transaction_id !~ '^[0-9]+$' 
            OR LENGTH(transaction_id) > 20
            OR value IS NULL 
            OR value = '0'
        `);
        
        if (invalidIdTx.rows.length > 0) {
            issues.push({
                type: 'transactions_invalid_id_or_value',
                severity: 'medium',
                count: invalidIdTx.rows.length,
                description: 'Transações com ID inválido ou valor nulo/zero',
                data: invalidIdTx.rows,
                fix_action: 'review_and_delete'
            });
        }
        
        const duplicateTx = await pool.query(`
            SELECT transaction_id, COUNT(*) as count
            FROM transactions 
            GROUP BY transaction_id 
            HAVING COUNT(*) > 1
        `);
        
        if (duplicateTx.rows.length > 0) {
            issues.push({
                type: 'transactions_duplicates',
                severity: 'medium',
                count: duplicateTx.rows.length,
                description: 'Transaction IDs duplicados',
                data: duplicateTx.rows,
                fix_action: 'remove_duplicates'
            });
        }
        
        const invalidLeads = await pool.query(`
            SELECT id, email, created_at
            FROM leads 
            WHERE email IS NULL 
            OR email = ''
            OR email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}$'
            LIMIT 20
        `);
        
        if (invalidLeads.rows.length > 0) {
            issues.push({
                type: 'leads_invalid_email',
                severity: 'low',
                count: invalidLeads.rows.length,
                description: 'Leads com email inválido ou vazio',
                data: invalidLeads.rows,
                fix_action: 'review'
            });
        }
        
        const oldEvents = await pool.query(`
            SELECT COUNT(*) as count, MIN(created_at) as oldest
            FROM funnel_events 
            WHERE created_at < '2025-01-01'
        `);
        
        if (parseInt(oldEvents.rows[0].count) > 0) {
            issues.push({
                type: 'funnel_very_old_events',
                severity: 'low',
                count: parseInt(oldEvents.rows[0].count),
                description: 'Eventos do funil muito antigos (antes de 2025)',
                data: { oldest: oldEvents.rows[0].oldest },
                fix_action: 'review_and_delete'
            });
        }
        
        res.json({
            summary: {
                totalIssues: issues.length,
                highSeverity: issues.filter(i => i.severity === 'high').length,
                mediumSeverity: issues.filter(i => i.severity === 'medium').length,
                lowSeverity: issues.filter(i => i.severity === 'low').length
            },
            issues,
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('Corrupted data check error:', error);
        res.status(500).json({ error: error.message });
    }
});

// DATA CLEANUP: Delete corrupted transactions
router.post('/api/admin/diagnostic/fix-corrupted', authenticateToken, async (req, res) => {
    try {
        const { action, transactionIds } = req.body;
        let result = { deleted: 0, fixed: 0, details: [] };
        
        if (action === 'delete_future_dates') {
            const deleted = await pool.query(`
                DELETE FROM transactions 
                WHERE created_at > NOW() + INTERVAL '1 day'
                RETURNING transaction_id, email
            `);
            result.deleted = deleted.rowCount;
            result.details = deleted.rows;
        }
        
        if (action === 'delete_invalid') {
            const deleted = await pool.query(`
                DELETE FROM transactions 
                WHERE (transaction_id !~ '^[0-9]+$' OR LENGTH(transaction_id) > 20)
                AND status != 'approved'
                RETURNING transaction_id, email
            `);
            result.deleted = deleted.rowCount;
            result.details = deleted.rows;
        }
        
        if (action === 'delete_specific' && transactionIds && transactionIds.length > 0) {
            const deleted = await pool.query(`
                DELETE FROM transactions 
                WHERE transaction_id = ANY($1)
                RETURNING transaction_id, email
            `, [transactionIds]);
            result.deleted = deleted.rowCount;
            result.details = deleted.rows;
        }
        
        if (action === 'remove_duplicates') {
            const deleted = await pool.query(`
                DELETE FROM transactions a
                USING transactions b
                WHERE a.transaction_id = b.transaction_id 
                AND a.created_at < b.created_at
                RETURNING a.transaction_id
            `);
            result.deleted = deleted.rowCount;
        }
        
        console.log(`🧹 Cleanup action "${action}": ${result.deleted} deleted, ${result.fixed} fixed`);
        
        res.json({
            success: true,
            action,
            result,
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('Fix corrupted error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Fix leads status
router.post('/api/admin/fix-leads-status', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(`
            UPDATE leads 
            SET status = 'converted',
                updated_at = NOW(),
                notes = COALESCE(notes, '') || E'\n[Auto-fix] Status corrigido para converted - ' || NOW()::text
            WHERE status != 'converted'
            AND LOWER(email) IN (
                SELECT DISTINCT LOWER(email) 
                FROM transactions 
                WHERE status = 'approved'
            )
            RETURNING id, email, status
        `);
        
        console.log(`✅ Fixed ${result.rowCount} leads with incorrect status`);
        
        const stats = await pool.query(`
            SELECT status, COUNT(*) as count 
            FROM leads 
            GROUP BY status
            ORDER BY count DESC
        `);
        
        res.json({ 
            success: true, 
            message: `${result.rowCount} leads corrigidos para 'converted'`,
            fixedLeads: result.rows.map(l => ({ id: l.id, email: l.email })),
            currentStats: stats.rows
        });
    } catch (error) {
        console.error('Error fixing leads status:', error);
        res.status(500).json({ error: 'Failed to fix leads status', details: error.message });
    }
});

// Debug endpoint: Customer journey
router.get('/api/admin/debug/customer-journey', authenticateToken, async (req, res) => {
    try {
        const { email, visitor_id } = req.query;
        if (!email && !visitor_id) {
            return res.status(400).json({ error: 'Provide email or visitor_id query parameter' });
        }
        
        let lead = null;
        let vid = visitor_id;
        if (email) {
            const leadResult = await pool.query(
                `SELECT * FROM leads WHERE LOWER(email) = LOWER($1) ORDER BY created_at DESC LIMIT 1`,
                [email]
            );
            if (leadResult.rows.length > 0) {
                lead = leadResult.rows[0];
                vid = lead.visitor_id;
            }
        }
        
        const events = vid ? await pool.query(
            `SELECT event, page, created_at, metadata FROM funnel_events WHERE visitor_id = $1 ORDER BY created_at ASC`,
            [vid]
        ) : { rows: [] };
        
        const transactions = email ? await pool.query(
            `SELECT transaction_id, product, value, status, monetizze_status, funnel_language, funnel_source, created_at FROM transactions WHERE LOWER(email) = LOWER($1) ORDER BY created_at ASC`,
            [email]
        ) : (lead ? await pool.query(
            `SELECT transaction_id, product, value, status, monetizze_status, funnel_language, funnel_source, created_at FROM transactions WHERE LOWER(email) = LOWER($1) ORDER BY created_at ASC`,
            [lead.email]
        ) : { rows: [] });
        
        const capiLogs = email ? await pool.query(
            `SELECT * FROM capi_purchase_logs WHERE LOWER(email) = LOWER($1) ORDER BY created_at ASC`,
            [email]
        ) : { rows: [] };
        
        res.json({
            lead: lead ? { id: lead.id, email: lead.email, name: lead.name, visitor_id: lead.visitor_id, status: lead.status, funnel_language: lead.funnel_language, products_purchased: lead.products_purchased, total_spent: lead.total_spent, created_at: lead.created_at } : null,
            visitor_id: vid,
            funnel_events: events.rows,
            transactions: transactions.rows,
            capi_purchase_logs: capiLogs.rows,
            summary: {
                total_events: events.rows.length,
                total_transactions: transactions.rows.length,
                upsell_events: events.rows.filter(e => e.event.includes('upsell')).map(e => ({ event: e.event, page: e.page, time: e.created_at }))
            }
        });
    } catch (error) {
        console.error('Customer journey error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Debug endpoint: Upsell tracking analysis
router.get('/api/admin/debug/upsell-tracking', authenticateToken, async (req, res) => {
    try {
        const upsellEvents = await pool.query(`
            SELECT event, COUNT(*) as count
            FROM funnel_events
            WHERE event LIKE '%upsell%'
            GROUP BY event
            ORDER BY count DESC
        `);
        
        const orphanedEvents = await pool.query(`
            SELECT fe.visitor_id, COUNT(*) as event_count, 
                   array_agg(DISTINCT fe.event) as events,
                   MIN(fe.created_at) as first_event,
                   MAX(fe.created_at) as last_event
            FROM funnel_events fe
            LEFT JOIN leads l ON fe.visitor_id = l.visitor_id
            WHERE fe.event LIKE '%upsell%' AND l.id IS NULL
            GROUP BY fe.visitor_id
            ORDER BY last_event DESC
            LIMIT 50
        `);
        
        const linkedEvents = await pool.query(`
            SELECT l.id as lead_id, l.email, l.name, fe.visitor_id,
                   COUNT(*) as event_count,
                   array_agg(DISTINCT fe.event) as events
            FROM funnel_events fe
            INNER JOIN leads l ON fe.visitor_id = l.visitor_id
            WHERE fe.event LIKE '%upsell%'
            GROUP BY l.id, l.email, l.name, fe.visitor_id
            ORDER BY MAX(fe.created_at) DESC
            LIMIT 50
        `);
        
        const recentUpsellEvents = await pool.query(`
            SELECT fe.*, 
                   l.email as lead_email, 
                   l.name as lead_name
            FROM funnel_events fe
            LEFT JOIN leads l ON fe.visitor_id = l.visitor_id
            WHERE fe.event LIKE '%upsell%'
            ORDER BY fe.created_at DESC
            LIMIT 100
        `);
        
        const transactionsWithoutLeadLink = await pool.query(`
            SELECT t.email, t.product, t.status, t.value, t.created_at,
                   l.visitor_id as lead_visitor_id,
                   (SELECT COUNT(*) FROM funnel_events fe WHERE fe.visitor_id = l.visitor_id AND fe.event LIKE '%upsell%') as upsell_events_count
            FROM transactions t
            LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
            WHERE t.status = 'approved'
            AND (t.product ILIKE '%recovery%' OR t.product ILIKE '%vault%' OR t.product ILIKE '%vision%' OR t.product ILIKE '%vip%')
            ORDER BY t.created_at DESC
            LIMIT 50
        `);
        
        res.json({
            summary: {
                totalUpsellEventTypes: upsellEvents.rows.length,
                orphanedVisitors: orphanedEvents.rows.length,
                linkedVisitors: linkedEvents.rows.length
            },
            eventBreakdown: upsellEvents.rows,
            orphanedEvents: orphanedEvents.rows,
            linkedEvents: linkedEvents.rows,
            recentEvents: recentUpsellEvents.rows,
            upsellTransactionsLinkStatus: transactionsWithoutLeadLink.rows
        });
        
    } catch (error) {
        console.error('Error in upsell tracking debug:', error);
        res.status(500).json({ error: error.message });
    }
});

// Debug endpoint: Find customer journey by email
router.get('/api/admin/debug/journey-by-email/:email', authenticateToken, async (req, res) => {
    try {
        const { email } = req.params;
        
        const leads = await pool.query(`
            SELECT * FROM leads WHERE LOWER(email) = LOWER($1)
        `, [email]);
        
        const transactions = await pool.query(`
            SELECT * FROM transactions WHERE LOWER(email) = LOWER($1) ORDER BY created_at
        `, [email]);
        
        const allEvents = [];
        for (const lead of leads.rows) {
            if (lead.visitor_id) {
                const events = await pool.query(`
                    SELECT * FROM funnel_events WHERE visitor_id = $1 ORDER BY created_at
                `, [lead.visitor_id]);
                allEvents.push({
                    lead_id: lead.id,
                    visitor_id: lead.visitor_id,
                    events: events.rows
                });
            }
        }
        
        if (transactions.rows.length > 0) {
            const firstTxTime = transactions.rows[0].created_at;
            const potentialEvents = await pool.query(`
                SELECT fe.*, l.email as potential_lead_email
                FROM funnel_events fe
                LEFT JOIN leads l ON fe.visitor_id = l.visitor_id
                WHERE fe.event LIKE '%upsell%'
                AND fe.created_at BETWEEN $1::timestamp - INTERVAL '30 minutes' AND $1::timestamp + INTERVAL '30 minutes'
                ORDER BY fe.created_at
            `, [firstTxTime]);
            
            allEvents.push({
                context: 'potential_matches_by_time',
                events: potentialEvents.rows
            });
        }
        
        res.json({
            email: email,
            leads: leads.rows,
            transactions: transactions.rows,
            eventsByLead: allEvents
        });
        
    } catch (error) {
        console.error('Error in journey by email debug:', error);
        res.status(500).json({ error: error.message });
    }
});

// Analytics endpoint for monthly breakdown by funnel
router.get('/api/admin/analytics/monthly-breakdown', authenticateToken, async (req, res) => {
    try {
        const leadsQuery = await pool.query(`
            SELECT 
                TO_CHAR(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') as month,
                COALESCE(funnel_source, 'main') as funnel_source,
                COUNT(*) as total_leads
            FROM leads
            GROUP BY month, funnel_source
            ORDER BY month, funnel_source
        `);
        
        const txQuery = await pool.query(`
            SELECT 
                TO_CHAR(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') as month,
                COALESCE(funnel_source, 'main') as funnel_source,
                status,
                COUNT(*) as total,
                COALESCE(SUM(CAST(value AS NUMERIC)), 0) as total_value
            FROM transactions
            GROUP BY month, funnel_source, status
            ORDER BY month, funnel_source, status
        `);
        
        const eventsQuery = await pool.query(`
            SELECT 
                TO_CHAR(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') as month,
                COALESCE(metadata->>'funnelSource', 'main') as funnel_source,
                event,
                COUNT(*) as total
            FROM funnel_events
            WHERE event IS NOT NULL
            GROUP BY month, funnel_source, event
            ORDER BY month, funnel_source, event
        `);
        
        const postbackLogsQuery = await pool.query(`
            SELECT 
                TO_CHAR(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') as month,
                COUNT(*) as total
            FROM postback_logs
            GROUP BY month
            ORDER BY month
        `);
        
        const capiLogsQuery = await pool.query(`
            SELECT 
                TO_CHAR(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') as month,
                COALESCE(funnel_source, 'unknown') as funnel_source,
                COUNT(*) as total,
                COALESCE(SUM(value), 0) as total_value
            FROM capi_purchase_logs
            GROUP BY month, funnel_source
            ORDER BY month, funnel_source
        `);
        
        res.json({
            leads: leadsQuery.rows,
            transactions: txQuery.rows,
            funnelEvents: eventsQuery.rows,
            postbackLogs: postbackLogsQuery.rows,
            capiPurchaseLogs: capiLogsQuery.rows
        });
    } catch (error) {
        console.error('Analytics error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Audit endpoint: inspect gclid quality across leads + transactions.
// Used to verify whether Google Ads campaigns are sending real gclids
// or polluted literals (e.g. "{gclid}" because the suffix template wasn't
// expanded by Google's auto-tagging).
router.get('/api/admin/debug/gclid-audit', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 30, 90);
        const today = await pool.query(`
            SELECT
                COUNT(*) FILTER (WHERE gclid IS NOT NULL AND gclid <> '') AS with_gclid,
                COUNT(*) FILTER (WHERE gclid LIKE '%{%' OR gclid LIKE '%}%') AS literal_macro,
                COUNT(*) FILTER (WHERE gclid IS NOT NULL AND gclid <> '' AND gclid NOT LIKE '%{%' AND gclid NOT LIKE '%}%') AS valid_looking,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(utm_source,'')) LIKE '%google%') AS utm_google,
                COUNT(*) FILTER (WHERE COALESCE(referrer,'') ILIKE '%youtube%' OR COALESCE(referrer,'') ILIKE '%googlesyndication%' OR COALESCE(referrer,'') ILIKE '%google.com%') AS google_referrer,
                COUNT(*) AS total_today
            FROM leads
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date
                  = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
        `);

        const window = await pool.query(`
            SELECT
                COUNT(*) FILTER (WHERE gclid IS NOT NULL AND gclid <> '') AS with_gclid,
                COUNT(*) FILTER (WHERE gclid LIKE '%{%' OR gclid LIKE '%}%') AS literal_macro,
                COUNT(*) FILTER (WHERE gclid IS NOT NULL AND gclid <> '' AND gclid NOT LIKE '%{%' AND gclid NOT LIKE '%}%') AS valid_looking,
                COUNT(*) AS total
            FROM leads
            WHERE created_at >= NOW() - make_interval(days => $1)
        `, [days]);

        const txWindow = await pool.query(`
            SELECT
                COUNT(*) FILTER (WHERE gclid IS NOT NULL AND gclid <> '') AS with_gclid,
                COUNT(*) FILTER (WHERE gclid LIKE '%{%' OR gclid LIKE '%}%') AS literal_macro,
                COUNT(*) FILTER (WHERE gclid IS NOT NULL AND gclid <> '' AND gclid NOT LIKE '%{%' AND gclid NOT LIKE '%}%') AS valid_looking,
                COUNT(*) AS total,
                COUNT(*) FILTER (WHERE status = 'approved') AS approved
            FROM transactions
            WHERE created_at >= NOW() - make_interval(days => $1)
        `, [days]);

        // Sample of recent leads classified as Google Ads, with raw fields
        const samples = await pool.query(`
            SELECT id, email, funnel_language, gclid, utm_source, utm_medium, utm_campaign, utm_content, utm_term, referrer, created_at
            FROM leads
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date
                  = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
              AND (gclid IS NOT NULL OR LOWER(COALESCE(utm_source,'')) LIKE '%google%')
            ORDER BY created_at DESC
            LIMIT 20
        `);

        // ALL recent leads from today (any source) so we can see what fields are arriving
        const anyToday = await pool.query(`
            SELECT id, email, funnel_language, funnel_source, gclid, utm_source, utm_medium, utm_campaign,
                   COALESCE(LEFT(referrer, 80), '') AS referrer,
                   COALESCE(LEFT(user_agent, 60), '') AS user_agent,
                   created_at
            FROM leads
            WHERE (created_at AT TIME ZONE 'America/Sao_Paulo')::date
                  = (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
            ORDER BY created_at DESC
            LIMIT 25
        `);

        // Group recent gclid VALUES so we can see the distinct shapes coming in
        const distinctGclids = await pool.query(`
            SELECT
                CASE
                    WHEN gclid IS NULL OR gclid = '' THEN '(empty)'
                    WHEN gclid LIKE '%{gclid}%' THEN '(literal {gclid})'
                    WHEN gclid LIKE '%{%' THEN '(literal macro)'
                    WHEN LENGTH(gclid) < 20 THEN '(too-short suspicious)'
                    ELSE '(valid-looking)'
                END AS gclid_kind,
                COUNT(*) AS count,
                MIN(LEFT(gclid, 30)) AS sample
            FROM leads
            WHERE created_at >= NOW() - make_interval(days => $1)
              AND (LOWER(COALESCE(utm_source,'')) LIKE '%google%' OR gclid IS NOT NULL)
            GROUP BY gclid_kind
            ORDER BY count DESC
        `, [days]);

        // Approved transactions of last N days that came from Google Ads:
        // did we successfully attribute them in gads_purchase_logs?
        const attribAudit = await pool.query(`
            SELECT
                COUNT(DISTINCT t.transaction_id) AS google_approved_tx,
                COUNT(DISTINCT t.transaction_id) FILTER (
                    WHERE COALESCE(t.gclid, l.gclid) IS NOT NULL
                      AND COALESCE(t.gclid, l.gclid) <> ''
                      AND COALESCE(t.gclid, l.gclid) NOT LIKE '%{%'
                ) AS with_valid_gclid,
                COUNT(DISTINCT t.transaction_id) FILTER (
                    WHERE COALESCE(t.gclid, l.gclid) LIKE '%{%'
                ) AS with_literal_gclid,
                COUNT(DISTINCT g.transaction_id) AS sent_to_google
            FROM transactions t
            LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
            LEFT JOIN gads_purchase_logs g ON g.transaction_id = t.transaction_id AND g.success = true
            WHERE t.status = 'approved'
              AND t.created_at >= NOW() - make_interval(days => $1)
              AND (
                LOWER(COALESCE(l.utm_source, '')) LIKE '%google%'
                OR COALESCE(t.gclid, l.gclid) IS NOT NULL
              )
        `, [days]);

        res.json({
            today: today.rows[0],
            window_days: days,
            leads_window: window.rows[0],
            transactions_window: txWindow.rows[0],
            attribution_window: attribAudit.rows[0],
            distinct_gclid_kinds: distinctGclids.rows,
            samples_today: samples.rows.map(r => ({
                ...r,
                gclid_is_literal: r.gclid && (r.gclid.includes('{') || r.gclid.includes('}')),
                gclid_preview: r.gclid ? (r.gclid.length > 40 ? r.gclid.slice(0, 40) + '...' : r.gclid) : null
            })),
            any_lead_today_sample: anyToday.rows,
            any_lead_today_sample: anyToday.rows
        });
    } catch (err) {
        console.error('gclid-audit error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ==================== FBC/FBP AUDIT ====================
// GET /api/admin/debug/fbc-audit?days=7
// Reports how many leads/transactions/CAPI purchases have fbc/fbp populated.
// Helps diagnose whether Facebook attribution is healthy or being lost upstream.
router.get('/api/admin/debug/fbc-audit', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 7, 90);

        const leadsAudit = await pool.query(`
            SELECT
                COUNT(*) AS total,
                COUNT(*) FILTER (WHERE fbc IS NOT NULL AND fbc <> '') AS with_fbc,
                COUNT(*) FILTER (WHERE fbp IS NOT NULL AND fbp <> '') AS with_fbp,
                COUNT(*) FILTER (WHERE (fbc IS NOT NULL AND fbc <> '') AND (fbp IS NOT NULL AND fbp <> '')) AS with_both,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(utm_source,'')) LIKE '%facebook%' OR LOWER(COALESCE(utm_source,'')) LIKE '%fb%' OR LOWER(COALESCE(utm_source,'')) LIKE '%meta%' OR LOWER(COALESCE(utm_source,'')) LIKE '%instagram%' OR LOWER(COALESCE(utm_source,'')) LIKE '%ig%') AS fb_traffic,
                COUNT(*) FILTER (WHERE (LOWER(COALESCE(utm_source,'')) LIKE '%facebook%' OR LOWER(COALESCE(utm_source,'')) LIKE '%fb%' OR LOWER(COALESCE(utm_source,'')) LIKE '%meta%' OR LOWER(COALESCE(utm_source,'')) LIKE '%instagram%' OR LOWER(COALESCE(utm_source,'')) LIKE '%ig%') AND fbc IS NOT NULL AND fbc <> '') AS fb_traffic_with_fbc
            FROM leads
            WHERE created_at >= NOW() - make_interval(days => $1)
        `, [days]);

        const txAudit = await pool.query(`
            SELECT
                COUNT(*) AS total,
                COUNT(*) FILTER (WHERE status = 'approved') AS approved,
                COUNT(*) FILTER (WHERE fbc IS NOT NULL AND fbc <> '') AS with_fbc,
                COUNT(*) FILTER (WHERE fbp IS NOT NULL AND fbp <> '') AS with_fbp,
                COUNT(*) FILTER (WHERE status = 'approved' AND fbc IS NOT NULL AND fbc <> '') AS approved_with_fbc,
                COUNT(*) FILTER (WHERE status = 'approved' AND fbp IS NOT NULL AND fbp <> '') AS approved_with_fbp,
                COUNT(*) FILTER (WHERE status = 'approved' AND fbc IS NOT NULL AND fbc <> '' AND fbp IS NOT NULL AND fbp <> '') AS approved_with_both
            FROM transactions
            WHERE created_at >= NOW() - make_interval(days => $1)
        `, [days]);

        const txEnriched = await pool.query(`
            SELECT
                COUNT(*) AS approved,
                COUNT(*) FILTER (
                    WHERE (t.fbc IS NOT NULL AND t.fbc <> '')
                       OR (l.fbc IS NOT NULL AND l.fbc <> '')
                ) AS with_fbc_after_lead_join
            FROM transactions t
            LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
            WHERE t.status = 'approved'
              AND t.created_at >= NOW() - make_interval(days => $1)
        `, [days]);

        const capiAudit = await pool.query(`
            SELECT
                COUNT(*) AS total_purchase_logs,
                COUNT(*) FILTER (WHERE capi_success = true) AS successful,
                COUNT(*) FILTER (WHERE has_fbc = true) AS sent_with_fbc,
                COUNT(*) FILTER (WHERE has_fbp = true) AS sent_with_fbp,
                COUNT(*) FILTER (WHERE has_fbc = true AND has_fbp = true) AS sent_with_both,
                COUNT(*) FILTER (WHERE has_email = true) AS sent_with_email,
                COUNT(*) FILTER (WHERE has_phone = true) AS sent_with_phone,
                COUNT(*) FILTER (WHERE lead_found = true) AS lead_found_in_db
            FROM capi_purchase_logs
            WHERE created_at >= NOW() - make_interval(days => $1)
        `, [days]);

        const sample = await pool.query(`
            SELECT t.transaction_id, t.email, t.value, t.status, t.created_at,
                   (t.fbc IS NOT NULL AND t.fbc <> '') AS tx_has_fbc,
                   (l.fbc IS NOT NULL AND l.fbc <> '') AS lead_has_fbc,
                   l.utm_source, l.utm_medium, l.funnel_source
            FROM transactions t
            LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
            WHERE t.status = 'approved'
              AND t.created_at >= NOW() - make_interval(days => $1)
            ORDER BY t.created_at DESC
            LIMIT 30
        `, [days]);

        const utmBreakdown = await pool.query(`
            SELECT
                COALESCE(NULLIF(LOWER(l.utm_source), ''), '(none)') AS utm_source,
                COUNT(DISTINCT t.transaction_id) AS approved_count,
                COUNT(DISTINCT t.transaction_id) FILTER (
                    WHERE (t.fbc IS NOT NULL AND t.fbc <> '')
                       OR (l.fbc IS NOT NULL AND l.fbc <> '')
                ) AS with_fbc,
                ROUND(SUM(CAST(t.value AS DECIMAL))::numeric, 2) AS revenue
            FROM transactions t
            LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
            WHERE t.status = 'approved'
              AND t.created_at >= NOW() - make_interval(days => $1)
            GROUP BY utm_source
            ORDER BY approved_count DESC
            LIMIT 15
        `, [days]);

        res.json({
            window_days: days,
            leads: leadsAudit.rows[0],
            transactions: txAudit.rows[0],
            transactions_enriched_via_lead_join: txEnriched.rows[0],
            capi_purchase_logs: capiAudit.rows[0],
            utm_breakdown: utmBreakdown.rows,
            recent_approved_sample: sample.rows
        });
    } catch (err) {
        console.error('fbc-audit error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ==================== RESEND MZ PURCHASES WITH CORRECT USD VALUES ====================
// This endpoint resends CAPI Purchase events for MZ products that were incorrectly
// reported with BRL-to-USD conversion (e.g., $97 sent as $17.46)
router.post('/api/admin/debug/resend-mz-purchases', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { transaction_ids, dry_run = true } = req.body;
        
        // MZ product codes (priced in USD)
        const mzProductCodes = ['353034', '353035', '353037', '353038', '353040', '353042', '353043', '353044'];
        
        // Build query - either specific IDs or all MZ products from last 7 days
        let query;
        let params;
        
        if (transaction_ids && Array.isArray(transaction_ids) && transaction_ids.length > 0) {
            query = `
                SELECT t.transaction_id, t.email, t.phone, t.name, t.product, t.value, 
                       t.status, t.funnel_language, t.funnel_source, t.created_at,
                       t.fbc, t.fbp, t.visitor_id, t.raw_data,
                       l.ip_address, l.user_agent, l.country_code, l.city, l.state, l.target_gender
                FROM transactions t
                LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
                WHERE t.transaction_id = ANY($1)
                  AND t.status = 'approved'
                ORDER BY t.created_at DESC
            `;
            params = [transaction_ids];
        } else {
            // Find all MZ products from last 7 days
            query = `
                SELECT t.transaction_id, t.email, t.phone, t.name, t.product, t.value, 
                       t.status, t.funnel_language, t.funnel_source, t.created_at,
                       t.fbc, t.fbp, t.visitor_id, t.raw_data,
                       l.ip_address, l.user_agent, l.country_code, l.city, l.state, l.target_gender
                FROM transactions t
                LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
                WHERE t.status = 'approved'
                  AND t.created_at >= NOW() - INTERVAL '7 days'
                  AND (
                    t.raw_data::text LIKE '%353034%' OR
                    t.raw_data::text LIKE '%353035%' OR
                    t.raw_data::text LIKE '%353037%' OR
                    t.raw_data::text LIKE '%353038%' OR
                    t.raw_data::text LIKE '%353040%' OR
                    t.raw_data::text LIKE '%353042%' OR
                    t.raw_data::text LIKE '%353043%' OR
                    t.raw_data::text LIKE '%353044%' OR
                    t.product ILIKE '%MZ%'
                  )
                ORDER BY t.created_at DESC
            `;
            params = [];
        }
        
        const result = await pool.query(query, params);
        
        if (result.rows.length === 0) {
            return res.json({ 
                success: true, 
                message: 'No MZ transactions found to resend',
                found: 0 
            });
        }
        
        const transactions = result.rows;
        const results = [];
        let sent = 0;
        let failed = 0;
        
        for (const tx of transactions) {
            try {
                // Extract product code from raw_data
                let productCode = '';
                try {
                    const rawData = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
                    productCode = String(rawData?.produto?.codigo || rawData?.['produto.codigo'] || '');
                } catch (e) {}
                
                const isMZProduct = mzProductCodes.includes(productCode) || (tx.product || '').toLowerCase().includes('mz');
                
                if (!isMZProduct) {
                    results.push({
                        transaction_id: tx.transaction_id,
                        email: tx.email,
                        skipped: true,
                        reason: 'Not a MZ product'
                    });
                    continue;
                }
                
                // Value is already in USD for MZ products - NO conversion needed
                const valueUSD = Math.round(parseFloat(tx.value) * 100) / 100;
                const funnelLanguage = tx.funnel_language || 'en';
                const funnelSource = tx.funnel_source || 'main';
                
                // Build user data
                const fbUserData = {
                    email: tx.email,
                    phone: tx.phone,
                    firstName: tx.name,
                    ip: tx.ip_address || null,
                    userAgent: tx.user_agent || null,
                    fbc: tx.fbc || null,
                    fbp: tx.fbp || null,
                    country: tx.country_code || null,
                    city: tx.city || null,
                    state: tx.state || null,
                    gender: tx.target_gender || null,
                    externalId: tx.visitor_id || null
                };
                
                // Build custom data with CORRECT USD value
                const fbCustomData = {
                    content_name: tx.product,
                    content_ids: [productCode || tx.transaction_id],
                    content_type: 'product',
                    value: valueUSD,
                    currency: 'USD',
                    order_id: tx.transaction_id,
                    num_items: 1,
                    customer_segmentation: 'new_customer_to_business'
                };
                
                // Event source URL
                let eventSourceUrl = funnelLanguage === 'es' 
                    ? 'https://espanhol.zappdetect.com/' 
                    : 'https://ingles.zappdetect.com/';
                
                // Use a NEW event_id to ensure Facebook receives this as a new event
                // Adding '_corrected' suffix to differentiate from original (wrong) event
                const eventId = `monetizze_${tx.transaction_id}_purchase_corrected`;
                
                const capiOptions = { language: funnelLanguage, eventTime: tx.created_at || null };
                
                if (dry_run) {
                    results.push({
                        transaction_id: tx.transaction_id,
                        email: tx.email,
                        product: tx.product,
                        product_code: productCode,
                        original_value: tx.value,
                        corrected_value_usd: valueUSD,
                        event_id: eventId,
                        dry_run: true,
                        would_send: true
                    });
                } else {
                    // Actually send to Facebook CAPI
                    console.log(`📤 RESEND MZ: Sending corrected Purchase for ${tx.email} (tx: ${tx.transaction_id}, value: $${valueUSD})...`);
                    
                    const capiResult = await sendToFacebookCAPI('Purchase', fbUserData, fbCustomData, eventSourceUrl, eventId, capiOptions);
                    
                    const firstResult = capiResult[0] || {};
                    const success = firstResult.success === true;
                    
                    results.push({
                        transaction_id: tx.transaction_id,
                        email: tx.email,
                        product: tx.product,
                        product_code: productCode,
                        original_value: tx.value,
                        corrected_value_usd: valueUSD,
                        event_id: eventId,
                        sent: true,
                        success,
                        capi_response: firstResult
                    });
                    
                    if (success) sent++;
                    else failed++;
                }
            } catch (txError) {
                results.push({
                    transaction_id: tx.transaction_id,
                    email: tx.email,
                    error: txError.message
                });
                failed++;
            }
        }
        
        res.json({
            success: true,
            dry_run,
            found: transactions.length,
            sent,
            failed,
            total_corrected_value_usd: results.reduce((sum, r) => sum + (r.corrected_value_usd || 0), 0),
            results
        });
        
    } catch (error) {
        console.error('resend-mz-purchases error:', error);
        res.status(500).json({ error: error.message });
    }
});

// Reenvia (forca) o Purchase de uma transacao do funil Instagram para o pixel
// GRAM SPY - 2026. Util para testar/reprocessar mesmo quando a venda ja foi
// reembolsada (o catch-up normal so processa status='approved').
// Body: { transaction_id, test_event_code? }
router.post('/api/admin/debug/resend-insta-purchase', authenticateToken, requireAdmin, async (req, res) => {
    try {
        const { INSTA_PIXELS } = require('../config');
        const { transaction_id, test_event_code = null } = req.body || {};
        if (!transaction_id) return res.status(400).json({ error: 'transaction_id required' });
        if (!INSTA_PIXELS.en?.token) return res.status(500).json({ error: 'INSTA_PIXELS.en token not configured' });

        const r = await pool.query(`
            SELECT t.transaction_id, t.email, t.phone, t.name, t.product, t.value, t.status,
                   t.funnel_language, t.created_at, t.fbc, t.fbp, t.visitor_id, t.raw_data,
                   l.ip_address, l.user_agent, l.country_code, l.city, l.state, l.target_gender, l.whatsapp
            FROM transactions t
            LEFT JOIN leads l ON LOWER(t.email) = LOWER(l.email)
            WHERE t.transaction_id = $1
            ORDER BY t.created_at DESC LIMIT 1
        `, [transaction_id]);
        if (r.rows.length === 0) return res.status(404).json({ error: `Transaction ${transaction_id} not found` });
        const tx = r.rows[0];

        // Extrai product code e ip/ua do raw_data (PerfectPay).
        let productCode = '', rawIp = null, rawUa = null, currencyEnum = null, rawFbc = null, rawFbp = null;
        try {
            const raw = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : tx.raw_data;
            productCode = String(raw?.product?.code || raw?.produto?.codigo || '');
            rawIp = raw?.customer?.ip || null;
            rawUa = raw?.customer?.user_agent || null;
            currencyEnum = raw?.currency_enum ?? null;
            rawFbc = raw?.metadata?._fbc || null;
            rawFbp = raw?.metadata?._fbp || null;
        } catch (e) {}

        // PerfectPay: currency_enum 1 = BRL, caso contrario USD.
        const rawValue = parseFloat(tx.value) || 0;
        const brlToUsd = parseFloat(process.env.CONVERSION_BRL_TO_USD || '0.18');
        const valueUSD = (currencyEnum === 1 || currencyEnum === '1')
            ? Math.round(rawValue * brlToUsd * 100) / 100
            : Math.round(rawValue * 100) / 100;

        const fbUserData = {
            email: tx.email,
            phone: tx.whatsapp || tx.phone,
            firstName: tx.name,
            ip: tx.ip_address || rawIp || null,
            userAgent: tx.user_agent || rawUa || null,
            fbc: tx.fbc || rawFbc || null,
            fbp: tx.fbp || rawFbp || null,
            country: tx.country_code || null,
            city: tx.city || null,
            state: tx.state || null,
            gender: tx.target_gender || null,
            externalId: tx.visitor_id ? [tx.visitor_id, tx.transaction_id] : tx.transaction_id
        };

        const fbCustomData = {
            content_name: tx.product,
            content_ids: [productCode || tx.transaction_id],
            content_type: 'product',
            value: valueUSD,
            currency: 'USD',
            order_id: tx.transaction_id,
            num_items: 1,
            customer_segmentation: 'new_customer_to_business'
        };

        const eventSourceUrl = 'https://go.zappdetect.com/ingles/';
        const eventId = `perfectpay_${tx.transaction_id}_purchase`;
        const capiOptions = {
            language: tx.funnel_language || 'en',
            eventTime: tx.created_at || null,
            pixelIds: [INSTA_PIXELS.en.id],
            accessToken: INSTA_PIXELS.en.token,
        };
        if (test_event_code) capiOptions.testEventCode = test_event_code;

        console.log(`📸 RESEND INSTA: forcing Purchase for ${tx.email} (tx ${tx.transaction_id}, $${valueUSD}) -> GRAM SPY ${INSTA_PIXELS.en.id}`);
        const capiResult = await sendToFacebookCAPI('Purchase', fbUserData, fbCustomData, eventSourceUrl, eventId, capiOptions);
        const first = capiResult[0] || {};

        // Reenviado com sucesso -> corrige o log para refletir o pixel GRAM SPY
        // (senao a auditoria continua acusando "pixel errado" para uma venda que
        // ja foi reprocessada para o pixel certo).
        if (first.success === true) {
            try {
                await pool.query(
                    `UPDATE capi_purchase_logs SET pixel_id = $2, pixel_name = $3, capi_success = true WHERE transaction_id = $1`,
                    [tx.transaction_id, INSTA_PIXELS.en.id, INSTA_PIXELS.en.name]
                );
            } catch (e) { /* best-effort */ }
        }

        res.json({
            success: first.success === true,
            transaction_id: tx.transaction_id,
            tx_status: tx.status,
            product: tx.product,
            product_code: productCode,
            value_usd: valueUSD,
            pixel: INSTA_PIXELS.en.id,
            pixel_name: INSTA_PIXELS.en.name,
            event_id: eventId,
            match_signals: {
                email: !!fbUserData.email, phone: !!fbUserData.phone,
                fbc: !!fbUserData.fbc, fbp: !!fbUserData.fbp,
                ip: !!fbUserData.ip, ua: !!fbUserData.userAgent,
            },
            events_received: first.result?.events_received ?? null,
            fbtrace_id: first.result?.fbtrace_id ?? null,
            capi_response: first,
        });
    } catch (error) {
        console.error('resend-insta-purchase error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== BACKFILL: Insta conversions from transactions ====================
// One-time (idempotent) job: percorre transações Gram Detect aprovadas que NÃO
// foram atribuídas a um lead do funil de Instagram (típico de venda de afiliado,
// onde o email do checkout diferiu do lead-capture) e:
//   1) marca converted=true se achar o lead por email OU visitor_id; ou
//   2) cria o lead convertido a partir dos dados da transação (PerfectPay).
// Seguro rodar quantas vezes quiser (não duplica: se já existe lead com o email,
// só marca convertido).
router.post('/api/admin/debug/backfill-insta-conversions', authenticateToken, requireAdmin, async (req, res) => {
    const INSTA_PRODUCT_CODES = ['PPPBF590', 'PPPBF591', 'PPPBF592', 'PPPBF593', 'PPPBF594', 'PPPBF595', 'PPPBF596', 'PPPBF597'];
    const dryRun = req.body && (req.body.dry_run === true || req.body.dry_run === 'true');
    try {
        const txr = await pool.query(`
            SELECT transaction_id, email, name, phone, value, status, visitor_id, raw_data, created_at
            FROM transactions
            WHERE status IN ('approved', 'converted')
              AND (LOWER(product) LIKE '%gram detect%' OR LOWER(product) LIKE '%gram esp%' OR raw_data::text ~* '(PPPBF59[0-7])')
              ORDER BY created_at ASC
        `);

        const summary = { scanned: txr.rows.length, already_linked: 0, marked_converted: 0, lead_created: 0, skipped_no_key: 0, details: [] };

        for (const tx of txr.rows) {
            let raw = {};
            try { raw = typeof tx.raw_data === 'string' ? JSON.parse(tx.raw_data) : (tx.raw_data || {}); } catch (e) {}
            const productCode = String(raw?.product?.code || '');
            const productName = String(raw?.product?.name || tx.product || '');
            const isInsta = /gram detect|gram esp/i.test(productName) || INSTA_PRODUCT_CODES.includes(productCode);
            if (!isInsta) continue;

            const email = (tx.email || raw?.customer?.email || '').toLowerCase() || null;
            const vid = tx.visitor_id || null;
            if (!email && !vid) { summary.skipped_no_key++; continue; }

            // 1) Já existe lead correspondente? (email OU visitor_id)
            const match = await pool.query(`
                SELECT id, converted FROM insta_stalker_leads
                WHERE (email IS NOT NULL AND $1 <> '' AND LOWER(email) = $1)
                   OR ($2 <> '' AND visitor_id = $2)
                ORDER BY created_at DESC LIMIT 1
            `, [email || '', vid || '']);

            if (match.rows.length > 0) {
                if (match.rows[0].converted) {
                    summary.already_linked++;
                } else {
                    if (!dryRun) {
                        await pool.query(`UPDATE insta_stalker_leads SET converted = true, converted_at = COALESCE(converted_at, $2) WHERE id = $1`,
                            [match.rows[0].id, tx.created_at || new Date()]);
                    }
                    summary.marked_converted++;
                    summary.details.push({ tx: tx.transaction_id, email, action: 'marked_converted', lead_id: match.rows[0].id });
                }
                continue;
            }

            // 2) Sem lead -> cria o lead convertido a partir da transação.
            const cust = raw?.customer || {};
            const meta = raw?.metadata || {};
            const buyerName = tx.name || cust.full_name || null;
            const buyerPhone = tx.phone || (cust.phone_area_code && cust.phone_number ? `+${cust.phone_area_code}${cust.phone_number}` : (cust.phone_number || null));
            const usernameGuess = (meta.src && !/^PPA/i.test(String(meta.src)))
                ? String(meta.src).slice(0, 250)
                : '(affiliate/checkout)';
            if (!dryRun) {
                await pool.query(`
                    INSERT INTO insta_stalker_leads (
                        username_searched, name, email, phone,
                        country, city, state,
                        utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                        language, converted, converted_at, contact_captured_at,
                        furthest_step, furthest_step_rank, reached_checkout_at, created_at
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                              'en', true, $13, $13, 'checkout', 7, $13, $13)
                `, [
                    usernameGuess, buyerName, email, buyerPhone,
                    cust.country || null, cust.city || null, cust.state || null,
                    meta.utm_source || null, meta.utm_medium || null, meta.utm_campaign || null,
                    meta.utm_content || null, meta.utm_term || null,
                    tx.created_at || new Date()
                ]);
            }
            summary.lead_created++;
            summary.details.push({ tx: tx.transaction_id, email, name: buyerName, action: 'lead_created' });
        }

        console.log(`🧩 Backfill insta conversions${dryRun ? ' (DRY RUN)' : ''}:`, JSON.stringify(summary).slice(0, 500));
        res.json({ success: true, dry_run: !!dryRun, ...summary });
    } catch (error) {
        console.error('backfill-insta-conversions error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== AUDIT: Insta CAPI Purchase coverage ====================
// Cruza TODAS as transações do funil Insta APROVADAS (front + upsells) dos
// últimos N dias com capi_purchase_logs e reporta quais dispararam Purchase
// (CAPI) com sucesso, quais faltaram/falharam e a SAÚDE DE ATRIBUIÇÃO (fbc/fbp).
// Cobre todos os idiomas: "Gram Detect" (EN) e "Gram Espião"/"Espion" (PT/ES/FR).
// Purchase sem fbc E sem fbp aparece no Events Manager mas NÃO atribui na
// campanha — é a causa nº1 de "IC marca e Purchase não".
//   GET /api/admin/debug/audit-insta-capi?days=7
//   GET /api/admin/debug/audit-insta-capi?days=7&lang=pt   -> só o funil PT
//   GET /api/admin/debug/audit-insta-capi?days=7&fix=1     -> reenvia os que faltaram
router.get('/api/admin/debug/audit-insta-capi', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(90, Math.max(1, parseInt(req.query.days, 10) || 7));
    const fix = req.query.fix === '1' || req.query.fix === 'true';
    const langFilter = ['en', 'es', 'pt', 'fr', 'it', 'de'].includes(String(req.query.lang || '').toLowerCase())
        ? String(req.query.lang).toLowerCase()
        : null;
    try {
        const params = [days];
        let langClause = '';
        if (langFilter) {
            params.push(langFilter);
            langClause = ` AND t.funnel_language = $${params.length}`;
        }
        const q = await pool.query(`
            SELECT t.transaction_id, t.product, t.value, t.created_at, t.funnel_source, t.email,
                   t.funnel_language,
                   c.capi_success, c.fb_events_received, c.pixel_id, c.pixel_name, c.created_at AS capi_at,
                   c.has_email, c.has_fbc, c.has_fbp, c.lead_found, c.has_phone, c.match_method,
                   EXTRACT(EPOCH FROM (c.created_at - t.created_at)) AS delay_sec
            FROM transactions t
            LEFT JOIN capi_purchase_logs c ON c.transaction_id = t.transaction_id
            WHERE t.status = 'approved'
              AND (
                    LOWER(t.product) LIKE '%gram detect%'
                 OR LOWER(t.product) LIKE '%gram esp%'
                 OR t.raw_data::text ~* '(PPPBF59[0-7])'
              )
              AND t.created_at >= NOW() - ($1 * INTERVAL '1 day')${langClause}
            ORDER BY t.created_at DESC
        `, params);

        // Front = produto base ("Gram Detect"/"Gram Espião" sem add-on). Upsell =
        // tem separador (—/ - ) ou palavra-chave de add-on (EN + PT/ES/FR).
        const isUpsell = (name) => /—|\s-\s|\bup\s*\d|message vault|tracker|vip|priority|vault|invisib|instant|cofre|mensagens|rastreador|multiperfil|analista|comportamento|acesso/i.test(String(name || ''));
        const summary = {
            days, lang: langFilter || 'all', total: q.rows.length,
            front: { total: 0, capi_ok: 0, capi_failed: 0, capi_missing: 0 },
            upsell: { total: 0, capi_ok: 0, capi_failed: 0, capi_missing: 0 },
            // Saúde de atribuição (só entre os que dispararam Purchase com sucesso).
            attribution: { with_fbc: 0, with_fbp: 0, with_lead: 0, no_fbc_no_fbp: 0 },
            by_lang: {},
            wrong_pixel: 0
        };
        const problems = [];
        const GRAM_PIXEL = '1511221260183373';
        const delays = [];
        const upsells = []; // detalhe de cada upsell p/ inspecao

        for (const r of q.rows) {
            const tier = isUpsell(r.product) ? 'upsell' : 'front';
            summary[tier].total++;
            const lg = r.funnel_language || 'unknown';
            if (!summary.by_lang[lg]) summary.by_lang[lg] = { total: 0, capi_ok: 0, capi_missing: 0, capi_failed: 0, with_fbc: 0, no_fbc_no_fbp: 0 };
            summary.by_lang[lg].total++;
            const hasLog = r.capi_success !== null && r.capi_success !== undefined;
            if (r.delay_sec !== null && r.delay_sec !== undefined) delays.push(Math.max(0, Math.round(r.delay_sec)));
            if (tier === 'upsell') {
                upsells.push({
                    tx: r.transaction_id, product: r.product, value: r.value, email: r.email, lang: lg,
                    capi_ok: r.capi_success === true, events_received: r.fb_events_received,
                    delay_sec: r.delay_sec !== null ? Math.round(r.delay_sec) : null,
                    match_method: r.match_method, has_email: r.has_email, has_fbc: r.has_fbc, has_fbp: r.has_fbp, lead_found: r.lead_found, has_phone: r.has_phone
                });
            }
            if (!hasLog) {
                summary[tier].capi_missing++;
                summary.by_lang[lg].capi_missing++;
                problems.push({ tier, lang: lg, status: 'MISSING', tx: r.transaction_id, product: r.product, value: r.value, created_at: r.created_at });
            } else if (r.capi_success === true) {
                summary[tier].capi_ok++;
                summary.by_lang[lg].capi_ok++;
                // Atribuição: sem fbc E sem fbp = evento chega no Events Manager mas
                // não casa com o clique do anúncio -> não conta na campanha.
                if (r.has_fbc) { summary.attribution.with_fbc++; summary.by_lang[lg].with_fbc++; }
                if (r.has_fbp) summary.attribution.with_fbp++;
                if (r.lead_found) summary.attribution.with_lead++;
                if (!r.has_fbc && !r.has_fbp) {
                    summary.attribution.no_fbc_no_fbp++;
                    summary.by_lang[lg].no_fbc_no_fbp++;
                    problems.push({ tier, lang: lg, status: 'NO_ATTRIBUTION', tx: r.transaction_id, product: r.product, match_method: r.match_method, note: 'Purchase enviado sem fbc/fbp — não atribui no Gerenciador' });
                }
                if (r.pixel_id && String(r.pixel_id) !== GRAM_PIXEL) {
                    summary.wrong_pixel++;
                    problems.push({ tier, lang: lg, status: 'WRONG_PIXEL', tx: r.transaction_id, product: r.product, pixel_id: r.pixel_id, pixel_name: r.pixel_name });
                }
            } else {
                summary[tier].capi_failed++;
                summary.by_lang[lg].capi_failed++;
                problems.push({ tier, lang: lg, status: 'FAILED', tx: r.transaction_id, product: r.product, value: r.value, created_at: r.created_at });
            }
        }

        // Latencia entre aprovacao da venda e disparo do Purchase (CAPI).
        delays.sort((a, b) => a - b);
        const timing = delays.length ? {
            count: delays.length,
            min_sec: delays[0],
            median_sec: delays[Math.floor(delays.length / 2)],
            max_sec: delays[delays.length - 1],
            avg_sec: Math.round(delays.reduce((s, x) => s + x, 0) / delays.length),
            over_60s: delays.filter(x => x > 60).length,
            over_300s: delays.filter(x => x > 300).length
        } : null;

        let fixResult = null;
        if (fix && (summary.front.capi_missing + summary.upsell.capi_missing) > 0) {
            // Dispara o catch-up (reenvia TODA aprovada sem log de CAPI dos últimos 7 dias).
            try {
                sendMissingCAPIPurchases().catch(e => console.error('audit fix catch-up error:', e.message));
                fixResult = 'catch-up disparado — reexecute a auditoria em ~1 min para confirmar';
            } catch (e) {
                fixResult = 'erro ao disparar catch-up: ' + e.message;
            }
        }

        const covOk = summary.front.capi_ok + summary.upsell.capi_ok;
        const covTotal = summary.total || 1;
        // Diagnóstico automático em 1 linha (o que olhar primeiro).
        let attribution_hint;
        if (summary.total === 0) {
            attribution_hint = 'Nenhuma venda aprovada Insta no período/idioma. Se você fez vendas, o webhook não está gravando a transação (token do webhook ou funnel_language errado).';
        } else if (covOk === 0) {
            attribution_hint = `${summary.total} venda(s) aprovada(s) mas NENHUM Purchase no CAPI — ver problems[] (MISSING/FAILED). Rode com &fix=1 para reenviar.`;
        } else if (summary.attribution.no_fbc_no_fbp > 0) {
            attribution_hint = `${summary.attribution.no_fbc_no_fbp}/${covOk} Purchase(s) sairam SEM fbc e SEM fbp — chegam no Events Manager mas NÃO atribuem na campanha (causa do "Purchase não marca").`;
        } else if (summary.wrong_pixel > 0) {
            attribution_hint = `${summary.wrong_pixel} Purchase(s) foram para um pixel DIFERENTE do GRAM SPY (${GRAM_PIXEL}).`;
        } else {
            attribution_hint = 'Purchases com fbc/fbp no pixel GRAM SPY — atribuição OK. Se ainda não aparece no Gerenciador, a campanha pode estar otimizando/reportando em outra conta/pixel, ou é a janela de atribuição.';
        }
        res.json({
            success: true,
            coverage_pct: Math.round((covOk / covTotal) * 100),
            attribution_hint,
            summary,
            timing,
            upsells,
            problems,
            fix_triggered: !!fix,
            fix_result: fixResult
        });
    } catch (error) {
        console.error('audit-insta-capi error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== DIAG: por que tanto "perfil sem info" ====================
// Investiga a origem do bucket "privacy_unknown" (is_private IS NULL) do funil.
//   GET /api/admin/debug/insta-privacy-diag?days=30
router.get('/api/admin/debug/insta-privacy-diag', authenticateToken, requireAdmin, async (req, res) => {
    const days = Math.min(120, Math.max(1, parseInt(req.query.days, 10) || 30));
    try {
        const q = await pool.query(`
            WITH base AS (
                SELECT *, COALESCE(visitor_id, 'id:' || id::text) AS uid
                FROM insta_stalker_leads
                WHERE created_at >= NOW() - ($1 * INTERVAL '1 day')
            )
            SELECT
              COUNT(*)                                                           AS total_rows,
              COUNT(DISTINCT uid)                                                AS distinct_visitors,
              COUNT(*) FILTER (WHERE is_private IS NULL)                         AS rows_null,
              COUNT(*) FILTER (WHERE is_private = true)                          AS rows_priv,
              COUNT(*) FILTER (WHERE is_private = false)                         AS rows_pub,
              -- visitantes que NUNCA tiveram privacidade gravada em nenhuma linha
              COUNT(DISTINCT uid) FILTER (WHERE is_private IS NOT NULL)          AS visitors_with_privacy,
              -- visitantes que chegaram no analyzing (rank>=2)
              COUNT(DISTINCT uid) FILTER (WHERE COALESCE(furthest_step_rank,1) >= 2) AS visitors_analyzing,
              -- linhas que chegaram no analyzing mas ficaram sem is_private
              COUNT(*) FILTER (WHERE COALESCE(furthest_step_rank,1) >= 2 AND is_private IS NULL) AS analyzing_rows_null,
              -- profile_found status
              COUNT(*) FILTER (WHERE profile_found IS NULL)                      AS rows_pf_null,
              COUNT(*) FILTER (WHERE profile_found = false)                      AS rows_pf_false,
              -- fontes das linhas sem privacidade
              COUNT(*) FILTER (WHERE is_private IS NULL AND (utm_source ILIKE 'email_blast%' OR utm_campaign = 'insta_launch')) AS null_from_blast,
              COUNT(*) FILTER (WHERE is_private IS NULL AND converted = true)    AS null_but_converted,
              COUNT(*) FILTER (WHERE is_private IS NULL AND COALESCE(furthest_step_rank,1) = 1) AS null_bounced_at_search
            FROM base
        `, [days]);

        // Distribuição de buscas por visitante (multi-search infla linhas NULL antigas)
        const dist = await pool.query(`
            WITH base AS (
                SELECT COALESCE(visitor_id, 'id:' || id::text) AS uid
                FROM insta_stalker_leads
                WHERE created_at >= NOW() - ($1 * INTERVAL '1 day')
            ), per AS (
                SELECT uid, COUNT(*) AS rows_cnt FROM base GROUP BY uid
            )
            SELECT
              COUNT(*) FILTER (WHERE rows_cnt = 1) AS visitors_1_row,
              COUNT(*) FILTER (WHERE rows_cnt = 2) AS visitors_2_rows,
              COUNT(*) FILTER (WHERE rows_cnt >= 3) AS visitors_3plus_rows,
              MAX(rows_cnt) AS max_rows_single_visitor
            FROM per
        `, [days]);

        res.json({ success: true, days, rows: q.rows[0], visitor_row_distribution: dist.rows[0] });
    } catch (error) {
        console.error('insta-privacy-diag error:', error);
        res.status(500).json({ error: error.message });
    }
});

// ==================== PERFECTPAY INTERCEPT (debug) ====================
// Recebe os dados capturados pelo interceptor JS nas páginas de checkout/upsell.
// CORS aberto porque roda no domínio da PerfectPay (centerpag.com).
// Endpoint público (sem auth) porque o script roda no browser do comprador.
// Grava tudo em pp_intercept_logs pra análise posterior no painel.

router.options('/api/debug/pp-intercept', (_req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
    res.set('Access-Control-Max-Age', '86400');
    res.status(204).end();
});

// Aceita tanto auth quanto público (o script no checkout não tem token admin)
router.post('/api/debug/pp-intercept', async (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cache-Control', 'no-store');
    try {
        const data = req.body || {};
        console.log('🔍 [PP-INTERCEPT]', JSON.stringify(data).slice(0, 500));

        // Garante que a tabela existe (create if not exists, idempotente)
        await pool.query(`
            CREATE TABLE IF NOT EXISTS pp_intercept_logs (
                id SERIAL PRIMARY KEY,
                intercept_type VARCHAR(20),
                url TEXT,
                method VARCHAR(10),
                body TEXT,
                headers TEXT,
                page_url TEXT,
                ppay_id VARCHAR(80),
                email VARCHAR(255),
                metadata JSONB DEFAULT '{}',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);

        await pool.query(`
            INSERT INTO pp_intercept_logs (intercept_type, url, method, body, headers, page_url, ppay_id, email, metadata)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `, [
            data.type || 'fetch',
            data.url || null,
            data.method || null,
            typeof data.body === 'string' ? data.body.slice(0, 5000) : JSON.stringify(data.body || '').slice(0, 5000),
            JSON.stringify(data.headers || {}),
            data.pageUrl || null,
            data.ppayId || null,
            data.email || null,
            JSON.stringify({
                timestamp: data.timestamp,
                response_status: data.responseStatus,
                response_body: typeof data.responseBody === 'string' ? data.responseBody.slice(0, 2000) : null,
            })
        ]);

        res.json({ ok: true });
    } catch (e) {
        console.error('pp-intercept error:', e.message);
        res.json({ ok: false });
    }
});

// Ver os logs capturados (admin)
router.get('/api/admin/debug/pp-intercept-logs', authenticateToken, async (req, res) => {
    try {
        // Garante tabela
        await pool.query(`
            CREATE TABLE IF NOT EXISTS pp_intercept_logs (
                id SERIAL PRIMARY KEY,
                intercept_type VARCHAR(20),
                url TEXT,
                method VARCHAR(10),
                body TEXT,
                headers TEXT,
                page_url TEXT,
                ppay_id VARCHAR(80),
                email VARCHAR(255),
                metadata JSONB DEFAULT '{}',
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        const limit = Math.min(parseInt(req.query.limit) || 100, 500);
        const q = await pool.query(`
            SELECT * FROM pp_intercept_logs
            ORDER BY created_at DESC
            LIMIT $1
        `, [limit]);
        res.json({ success: true, total: q.rows.length, logs: q.rows });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// ─── Customer timeline (jornada completa agrupada por compra) ───────────
// GET /api/admin/debug/customer-timeline/:email
// Retorna funnel_events (com page_url), transações agrupadas por compra
// (parentOrderId), logs CAPI com pixel, e dados do lead — tudo para montar
// a timeline visual no painel de admin.
router.get('/api/admin/debug/customer-timeline/:email', authenticateToken, async (req, res) => {
    try {
        const email = String(req.params.email).trim().toLowerCase();
        if (!email || !email.includes('@')) return res.status(400).json({ ok: false, error: 'email inválido' });

        // 1) Lead + visitor_id
        const leadQ = await pool.query(
            `SELECT id, email, name, status, total_spent, visitor_id, funnel_language,
                    country_code, utm_source, utm_campaign, created_at
               FROM leads WHERE LOWER(email) = $1 ORDER BY created_at DESC LIMIT 1`, [email]);
        const lead = leadQ.rows[0] || null;
        const vid = lead ? lead.visitor_id : null;

        // Também busca visitor_id das transações (caso lead não exista)
        let vids = new Set();
        if (vid) vids.add(vid);
        const txVids = await pool.query(
            `SELECT DISTINCT visitor_id FROM transactions WHERE LOWER(email) = $1 AND visitor_id IS NOT NULL`, [email]);
        txVids.rows.forEach(r => vids.add(r.visitor_id));
        const vidArr = [...vids];

        // 2) Funnel events (com page_url!) — de todos os visitor_ids
        let funnelEvents = [];
        if (vidArr.length) {
            const feQ = await pool.query(
                `SELECT event, page_url, created_at, metadata
                   FROM funnel_events WHERE visitor_id = ANY($1)
                   ORDER BY created_at ASC LIMIT 200`, [vidArr]);
            funnelEvents = feQ.rows.map(r => ({
                event: r.event,
                page_url: r.page_url || null,
                host: (() => { try { return new URL(r.page_url).hostname; } catch (_) { return null; } })(),
                ts: r.created_at,
                metadata: r.metadata || {},
            }));
        }

        // 3) Transactions — com raw_data para agrupar por parentOrderId
        const txQ = await pool.query(
            `SELECT transaction_id, product, value, status, created_at, updated_at,
                    raw_data, visitor_id, funnel_language, funnel_source
               FROM transactions WHERE LOWER(email) = $1
               ORDER BY created_at ASC LIMIT 50`, [email]);

        // Agrupar por compra (parentOrderId do Paggins)
        const compras = {};
        const txList = txQ.rows.map(r => {
            const rd = typeof r.raw_data === 'string' ? JSON.parse(r.raw_data) : (r.raw_data || {});
            const pg = (rd._paggins && rd._paggins.data) || {};
            const parentId = pg.parentOrderId || pg.orderId || r.transaction_id;
            const affCode = pg.affiliateCode || ((rd.commission || []).find(c => c.affiliation_type_enum_key === 'affiliate') || {}).affiliation_code || null;
            const isUpsell = (pg.orderType === 'UPSELL') || (pg.itemType === 'UPSELL') || /UP\d/i.test(r.product);
            const tx = {
                id: r.transaction_id,
                product: r.product,
                value: parseFloat(r.value) || 0,
                status: r.status,
                ts: r.created_at,
                type: isUpsell ? (r.product.match(/(UP\d)/i) || ['', 'UP'])[1].toUpperCase() : 'BASE',
                parentOrderId: parentId,
                affiliateCode: affCode,
                currency: pg.originalCurrency || 'USD',
                conversionData: pg.conversionData || {},
            };
            if (!compras[parentId]) compras[parentId] = { orderId: parentId, txs: [], total: 0 };
            compras[parentId].txs.push(tx);
            compras[parentId].total += tx.value;
            return tx;
        });

        // Ordenar compras por data da primeira transação
        const comprasList = Object.values(compras).sort((a, b) =>
            new Date(a.txs[0].ts) - new Date(b.txs[0].ts)
        );

        // 4) CAPI purchase logs
        const capiQ = await pool.query(
            `SELECT transaction_id, product, value, currency, pixel_id, pixel_name,
                    capi_success, fb_events_received, match_method, event_source_url,
                    created_at
               FROM capi_purchase_logs WHERE LOWER(email) = $1
               ORDER BY created_at ASC LIMIT 50`, [email]);
        const capiMap = {};
        capiQ.rows.forEach(r => { capiMap[r.transaction_id] = r; });

        // 5) Domínios de afiliado (se for afiliado)
        //    Tenta pelo affiliate_code da transação; se não tiver, extrai o ?aff= dos funnel events.
        let affCode = txList[0] && txList[0].affiliateCode;
        if (!affCode && funnelEvents.length) {
            for (const fe of funnelEvents) {
                if (!fe.page_url) continue;
                try {
                    const u = new URL(fe.page_url);
                    const a = u.searchParams.get('aff') || u.searchParams.get('ref');
                    if (a) { affCode = a.trim().toUpperCase(); break; }
                } catch (_) {}
            }
        }
        let affiliateDomains = [];
        if (affCode) {
            const adQ = await pool.query(
                `SELECT ad.host, ad.pixel_id, ad.status
                   FROM afiliado_codigos ac
                   JOIN afiliado_dominio ad ON ad.email = REPLACE(ac.grupo, 'e:', '')
                  WHERE ac.codigo = $1`, [affCode.toUpperCase()]);
            affiliateDomains = adQ.rows;
        }

        // 6) Montar domínios visitados (dos funnel events)
        const hostsVisitados = [...new Set(funnelEvents.map(e => e.host).filter(Boolean))];

        res.json({
            ok: true,
            customer: {
                email,
                name: lead ? lead.name : (txList[0] && txList[0].conversionData.name) || null,
                phone: lead ? undefined : undefined,
                country: lead ? lead.country_code : (txList[0] && txList[0].conversionData.countryCode) || null,
                visitor_ids: vidArr,
            },
            affiliate: affCode ? { code: affCode, domains: affiliateDomains } : null,
            funnelEvents,
            hostsVisitados,
            compras: comprasList.map((c, idx) => ({
                num: idx + 1,
                orderId: c.orderId,
                total: c.total,
                txs: c.txs.map(tx => ({
                    ...tx,
                    capi: capiMap[tx.id] ? {
                        pixel_id: capiMap[tx.id].pixel_id,
                        pixel_name: capiMap[tx.id].pixel_name,
                        success: capiMap[tx.id].capi_success,
                        events_received: capiMap[tx.id].fb_events_received,
                        event_source_url: capiMap[tx.id].event_source_url,
                        match_method: capiMap[tx.id].match_method,
                    } : null,
                })),
            })),
            summary: {
                totalTxs: txList.length,
                totalValue: txList.reduce((s, t) => s + t.value, 0),
                totalCompras: comprasList.length,
                capiSent: capiQ.rows.filter(r => r.capi_success).length,
                capiFailed: capiQ.rows.filter(r => !r.capi_success).length,
            },
        });
    } catch (e) {
        console.error('[customer-timeline]', e);
        res.status(500).json({ ok: false, error: e.message });
    }
});

module.exports = router;
