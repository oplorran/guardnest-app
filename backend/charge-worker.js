#!/usr/bin/env node
/**
 * Worker de Cobrança Automática
 * 
 * Usa Playwright para preencher o checkout com dados de cartão salvos
 * e processar cobranças recorrentes.
 * 
 * Uso:
 *   railway run node charge-worker.js                    # Dry-run (não submete)
 *   railway run node charge-worker.js --live             # Modo live (submete de verdade)
 *   railway run node charge-worker.js --period=agosto-26 # Filtra por período
 *   railway run node charge-worker.js --email=x@y.com    # Processa só esse email
 *   railway run node charge-worker.js --limit=5          # Limite de cobranças
 *   railway run node charge-worker.js --headed           # Mostra o navegador
 * 
 * Requisitos:
 *   - DATABASE_URL configurado
 *   - Playwright instalado (npm i playwright)
 *   - Chromium instalado (npx playwright install chromium)
 */

const { chromium } = require('playwright');
const { Pool } = require('pg');

// Parse args
const args = process.argv.slice(2);
const LIVE_MODE = args.includes('--live');
const HEADED = args.includes('--headed');
const PERIOD = args.find(a => a.startsWith('--period='))?.split('=')[1];
const EMAIL = args.find(a => a.startsWith('--email='))?.split('=')[1];
const LIMIT = parseInt(args.find(a => a.startsWith('--limit='))?.split('=')[1]) || 10;

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

// Timeouts
const CHECKOUT_TIMEOUT = 60000;  // 60s pra carregar checkout
const SUBMIT_TIMEOUT = 45000;    // 45s pra processar pagamento
const RESULT_TIMEOUT = 30000;    // 30s pra detectar resultado

/**
 * Busca cobranças pendentes
 */
async function getPendingCharges() {
    let where = [`status = 'pending'`];
    let params = [];
    let idx = 1;

    if (PERIOD) {
        where.push(`billing_period = $${idx++}`);
        params.push(PERIOD);
    }
    if (EMAIL) {
        where.push(`customer_email = $${idx++}`);
        params.push(EMAIL.toLowerCase());
    }

    const q = await pool.query(`
        SELECT 
            sc.id,
            sc.customer_email,
            sc.customer_name,
            sc.customer_phone,
            sc.billing_period,
            sc.checkout_url,
            sc.amount,
            sc.currency
        FROM subscription_charges sc
        WHERE ${where.join(' AND ')}
        ORDER BY sc.created_at ASC
        LIMIT $${idx}
    `, [...params, LIMIT]);

    return q.rows;
}

/**
 * Busca dados do cartão salvo para um email
 */
async function getSavedCard(email) {
    const q = await pool.query(`
        SELECT 
            session_id,
            form_data,
            card_brand,
            card_bin,
            card_last4,
            page_url,
            created_at
        FROM checkout_sessions
        WHERE email = $1
            AND form_data IS NOT NULL
            AND jsonb_typeof(form_data) = 'object'
            AND form_data != '{}'::jsonb
        ORDER BY created_at DESC
        LIMIT 1
    `, [email.toLowerCase()]);

    if (!q.rows.length) return null;

    const row = q.rows[0];
    const fd = row.form_data || {};

    // Extrai campos do form_data
    // Estrutura: { fieldName: { value, type } } ou { fieldName: "value" }
    const extract = (keys) => {
        for (const key of keys) {
            for (const [k, v] of Object.entries(fd)) {
                if (k.toLowerCase().includes(key.toLowerCase())) {
                    return typeof v === 'object' ? v.value : v;
                }
            }
        }
        return null;
    };

    return {
        session_id: row.session_id,
        card_brand: row.card_brand,
        card_bin: row.card_bin,
        card_last4: row.card_last4,
        name: extract(['name', 'nome', 'fullname', 'full_name']) || '',
        email: email,
        cardNumber: extract(['cardNumber', 'card_number', 'numero', 'pan']),
        cvv: extract(['cvv', 'cvc', 'securityCode', 'security_code', 'codigo']),
        expMonth: extract(['month', 'mes', 'expMonth', 'cardExpirationMonth']),
        expYear: extract(['year', 'ano', 'expYear', 'cardExpirationYear']),
        holderName: extract(['holder', 'titular', 'cardholderName', 'cardholder'])
    };
}

/**
 * Atualiza status da cobrança no banco
 */
async function updateChargeStatus(chargeId, status, details = {}) {
    const { transaction_id, decline_reason, error } = details;

    await pool.query(`
        UPDATE subscription_charges 
        SET 
            status = $2,
            completed_at = CASE WHEN $2 IN ('approved', 'refused') THEN CURRENT_TIMESTAMP ELSE completed_at END,
            transaction_id = COALESCE($3, transaction_id),
            decline_reason = COALESCE($4, decline_reason),
            metadata = metadata || $5::jsonb
        WHERE id = $1
    `, [
        chargeId,
        status,
        transaction_id || null,
        decline_reason || null,
        JSON.stringify({ 
            worker_processed_at: new Date().toISOString(),
            error: error || null,
            live_mode: LIVE_MODE
        })
    ]);
}

/**
 * Processa uma cobrança individual
 */
async function processCharge(charge, card, browser) {
    const logPrefix = `[${charge.customer_email}]`;
    console.log(`${logPrefix} Iniciando...`);

    if (!card || !card.cardNumber) {
        console.log(`${logPrefix} ❌ Cartão não encontrado ou incompleto`);
        await updateChargeStatus(charge.id, 'error', { error: 'card_not_found' });
        return { success: false, reason: 'card_not_found' };
    }

    console.log(`${logPrefix} Cartão: ${card.card_brand || '?'} ...${card.card_last4 || '????'}`);

    const context = await browser.newContext({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15',
        viewport: { width: 390, height: 844 },
        isMobile: true
    });

    const page = await context.newPage();
    let result = { success: false, reason: 'unknown' };

    try {
        // 1. Carregar checkout
        console.log(`${logPrefix} Carregando checkout...`);
        await page.goto(charge.checkout_url, { waitUntil: 'domcontentloaded', timeout: CHECKOUT_TIMEOUT });
        await page.waitForTimeout(3000);

        // 2. Preencher campos
        console.log(`${logPrefix} Preenchendo formulário...`);

        // Helper pra preencher campo
        const fill = async (selectors, value) => {
            if (!value) return false;
            for (const sel of selectors) {
                try {
                    const el = await page.$(sel);
                    if (el) {
                        await el.fill(String(value), { timeout: 2000 });
                        return true;
                    }
                } catch (e) {}
            }
            return false;
        };

        const selectOpt = async (selectors, value) => {
            if (!value) return false;
            for (const sel of selectors) {
                try {
                    const el = await page.$(sel);
                    if (el) {
                        await el.selectOption(String(value), { timeout: 2000 });
                        return true;
                    }
                } catch (e) {}
            }
            return false;
        };

        // Preenche os campos
        const filled = {
            name: await fill([
                'input[name*="name" i]', 
                'input[placeholder*="name" i]', 
                'input[placeholder*="nome" i]'
            ], card.name),

            email: await fill([
                'input[type="email"]', 
                'input[name*="email" i]'
            ], card.email),

            cardNumber: await fill([
                'input[name*="card" i]', 
                'input[placeholder*="card" i]', 
                'input[id*="card" i]',
                'input[name*="number" i]'
            ], card.cardNumber),

            cvv: await fill([
                'input[name*="cvv" i]', 
                'input[name*="cvc" i]', 
                'input[placeholder*="cvv" i]',
                'input[id*="cvv" i]',
                'input[name*="security" i]'
            ], card.cvv),

            holderName: await fill([
                'input[name*="holder" i]', 
                'input[placeholder*="holder" i]',
                'input[name*="titular" i]'
            ], card.holderName || card.name),

            month: await selectOpt([
                'select[name*="month" i]', 
                'select[id*="month" i]'
            ], card.expMonth),

            year: await selectOpt([
                'select[name*="year" i]', 
                'select[id*="year" i]'
            ], card.expYear)
        };

        console.log(`${logPrefix} Campos preenchidos:`, Object.entries(filled).filter(([,v]) => v).map(([k]) => k).join(', '));

        // Verifica se campos críticos foram preenchidos
        if (!filled.cardNumber || !filled.cvv) {
            console.log(`${logPrefix} ❌ Falha ao preencher campos críticos`);
            await updateChargeStatus(charge.id, 'error', { error: 'form_fill_failed' });
            return { success: false, reason: 'form_fill_failed' };
        }

        await page.waitForTimeout(1500);

        // 3. Submeter (só no modo live)
        if (!LIVE_MODE) {
            console.log(`${logPrefix} 🔸 DRY-RUN: formulário preenchido, não submetendo`);
            await updateChargeStatus(charge.id, 'pending', { error: 'dry_run' });
            result = { success: true, reason: 'dry_run', filled };
        } else {
            console.log(`${logPrefix} 🔴 LIVE: clicando em Buy now...`);

            // Clica no botão de compra
            let clicked = false;
            for (const sel of [
                'button:has-text("Buy now")', 
                'button:has-text("Comprar")',
                'button:has-text("Finalizar")',
                'button[type="submit"]', 
                '.buy-now', 
                '#buy-now',
                '#finish-buy-btn'
            ]) {
                try {
                    const el = await page.$(sel);
                    if (el) { 
                        await el.click({ timeout: 3000 }); 
                        clicked = true; 
                        break; 
                    }
                } catch (e) {}
            }

            if (!clicked) {
                console.log(`${logPrefix} ❌ Botão de compra não encontrado`);
                await updateChargeStatus(charge.id, 'error', { error: 'submit_button_not_found' });
                return { success: false, reason: 'submit_button_not_found' };
            }

            // Espera processamento
            console.log(`${logPrefix} Aguardando resultado...`);
            await page.waitForTimeout(SUBMIT_TIMEOUT);

            // 4. Detectar resultado
            const finalUrl = page.url();
            const pageText = await page.textContent('body').catch(() => '');

            if (finalUrl.includes('/thanks') || 
                finalUrl.includes('success') || 
                finalUrl.includes('obrigado') ||
                /approved|aprovad|sucesso|parabéns/i.test(pageText)) {
                
                // Tenta extrair código da transação
                const txMatch = pageText.match(/(?:code|código|transação)[:\s]*([A-Z0-9]+)/i);
                const txId = txMatch?.[1] || null;

                console.log(`${logPrefix} ✅ APROVADO${txId ? ` (${txId})` : ''}`);
                await updateChargeStatus(charge.id, 'approved', { transaction_id: txId });
                result = { success: true, reason: 'approved', transaction_id: txId };

            } else if (finalUrl.includes('/3ds') || 
                       /security check|verificação|bank|banco/i.test(pageText)) {
                
                console.log(`${logPrefix} ⚠️ 3DS necessário (precisa do titular)`);
                await updateChargeStatus(charge.id, 'needs_3ds', { decline_reason: '3ds_challenge' });
                result = { success: false, reason: 'needs_3ds' };

            } else if (/refused|recusad|declined|negad|error|erro|falha/i.test(pageText)) {
                
                const reasonMatch = pageText.match(/(?:motivo|reason)[:\s]*([^.]+)/i);
                const declineReason = reasonMatch?.[1]?.trim() || 'card_declined';

                console.log(`${logPrefix} ❌ RECUSADO: ${declineReason}`);
                await updateChargeStatus(charge.id, 'refused', { decline_reason: declineReason });
                result = { success: false, reason: 'refused', decline_reason: declineReason };

            } else {
                console.log(`${logPrefix} ❓ Resultado incerto. URL: ${finalUrl}`);
                await updateChargeStatus(charge.id, 'uncertain', { 
                    error: 'result_unclear',
                    final_url: finalUrl 
                });
                result = { success: false, reason: 'uncertain', final_url: finalUrl };
            }
        }

    } catch (err) {
        console.error(`${logPrefix} ❌ Erro:`, err.message);
        await updateChargeStatus(charge.id, 'error', { error: err.message });
        result = { success: false, reason: 'error', error: err.message };

    } finally {
        await context.close();
    }

    return result;
}

/**
 * Main
 */
async function main() {
    console.log('═══════════════════════════════════════════════════════════');
    console.log('  CHARGE WORKER - Cobrança Automática');
    console.log('═══════════════════════════════════════════════════════════');
    console.log(`  Modo: ${LIVE_MODE ? '🔴 LIVE (cobranças reais!)' : '🔸 DRY-RUN (só preenche)'}`);
    console.log(`  Período: ${PERIOD || 'todos'}`);
    console.log(`  Email: ${EMAIL || 'todos'}`);
    console.log(`  Limite: ${LIMIT}`);
    console.log(`  Headed: ${HEADED}`);
    console.log('═══════════════════════════════════════════════════════════\n');

    if (LIVE_MODE) {
        console.log('⚠️  ATENÇÃO: Modo LIVE ativado. Cobranças serão reais!');
        console.log('    Aguardando 5 segundos... (Ctrl+C para cancelar)\n');
        await new Promise(r => setTimeout(r, 5000));
    }

    // 1. Buscar cobranças pendentes
    console.log('Buscando cobranças pendentes...');
    const charges = await getPendingCharges();
    console.log(`Encontradas: ${charges.length} cobranças\n`);

    if (!charges.length) {
        console.log('Nenhuma cobrança pendente. Saindo.');
        await pool.end();
        return;
    }

    // 2. Abrir navegador
    const browser = await chromium.launch({ 
        headless: !HEADED,
        slowMo: HEADED ? 100 : 0
    });

    // 3. Processar cada cobrança
    const results = { approved: 0, refused: 0, needs_3ds: 0, error: 0, dry_run: 0 };

    for (let i = 0; i < charges.length; i++) {
        const charge = charges[i];
        console.log(`\n[${i + 1}/${charges.length}] Processando ${charge.customer_email}...`);

        // Buscar cartão salvo
        const card = await getSavedCard(charge.customer_email);
        
        // Processar
        const result = await processCharge(charge, card, browser);
        results[result.reason] = (results[result.reason] || 0) + 1;

        // Delay entre cobranças
        if (i < charges.length - 1) {
            console.log('Aguardando 3s antes da próxima...');
            await new Promise(r => setTimeout(r, 3000));
        }
    }

    // 4. Fechar navegador
    await browser.close();

    // 5. Resumo
    console.log('\n═══════════════════════════════════════════════════════════');
    console.log('  RESUMO');
    console.log('═══════════════════════════════════════════════════════════');
    console.log(`  ✅ Aprovadas:   ${results.approved || 0}`);
    console.log(`  ❌ Recusadas:   ${results.refused || 0}`);
    console.log(`  ⚠️  3DS needed:  ${results.needs_3ds || 0}`);
    console.log(`  🔸 Dry-run:     ${results.dry_run || 0}`);
    console.log(`  ❗ Erros:       ${results.error || 0}`);
    console.log('═══════════════════════════════════════════════════════════\n');

    await pool.end();
}

main().catch(err => {
    console.error('Erro fatal:', err);
    process.exit(1);
});
