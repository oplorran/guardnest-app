/* eslint-disable */
/**
 * Wave 3 — script unificado.
 *
 * Modos:
 *   create-assets       Cria 1 lista + 3 messages + 3 campaigns por idioma (EN/ES)
 *                       e persiste em blast_assets_v3_full.
 *   show-assets         Lista o que ja foi criado.
 *   test                Manda 1 email para um endereco (--email=X --lang=en --num=1).
 *   test-all            Manda 6 emails (3 EN + 3 ES) para um endereco (--email=X).
 *   send                Dispara em massa (--lang=en --num=1 [--limit=N] [--dry-run]).
 *
 * Exemplos:
 *   railway run -- node backend/_scripts/blast-v3.js create-assets
 *   railway run -- node backend/_scripts/blast-v3.js test-all --email=opablolorran@gmail.com
 *   railway run -- node backend/_scripts/blast-v3.js send --lang=en --num=1
 *
 * O cabecalho/proximo-passo de cada chamada e impresso no terminal.
 */

const { Client } = require('pg');
const acService = require('../src/services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../src/config');

// ----- args -----
const args = process.argv.slice(2);
const mode = args[0];
const flags = {};
for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
        const [k, v] = a.replace(/^--/, '').split('=');
        flags[k] = v === undefined ? true : v;
    }
}

if (!mode) {
    console.error('Uso: node blast-v3.js <create-assets|show-assets|test|test-all|send> [--flags]');
    process.exit(1);
}

// ----- config -----
const TRACKING_BASE = 'https://zapspy-funnel-production.up.railway.app';
const BLAST_CATEGORY = 'blast_recovery_v3';
const PREVIEW_KEY = process.env.BLAST_V3_PREVIEW_KEY || 'preview-v3-2026';

const SUBJECTS = {
    en: {
        1: 'We found something in your search...',
        2: 'Your report expires soon — important update',
        3: '[Final Notice] Your analysis will be deleted',
        4: 'Your report is still saved for you',
    },
    es: {
        1: 'Encontramos algo en tu búsqueda...',
        2: 'Tu reporte expira pronto — actualización importante',
        3: '[Aviso Final] Tu análisis será eliminado',
        4: 'Tu reporte sigue guardado para ti',
    },
};

const LIST_NAMES = {
    en: 'ZapSpy - Recovery Blast v3 EN',
    es: 'ZapSpy - Recovery Blast v3 ES',
};

const CAMPAIGN_NAME = (lang, num) => `Recovery Blast v3 ${lang.toUpperCase()} #${num}`;

// ----- AC helpers -----

async function acGet(action, params = {}) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    const txt = await r.text();
    if (!txt || !txt.trim()) throw new Error(`AC ${action} GET empty (HTTP ${r.status})`);
    try { return JSON.parse(txt); } catch { throw new Error(`AC ${action} GET non-JSON: ${txt.slice(0, 200)}`); }
}

async function acPost(action, formData) {
    const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
    const body = new URLSearchParams({ api_key: AC_API_KEY, ...formData });
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    const txt = await r.text();
    if (!txt || !txt.trim()) throw new Error(`AC ${action} POST empty (HTTP ${r.status})`);
    try { return JSON.parse(txt); } catch { throw new Error(`AC ${action} POST non-JSON: ${txt.slice(0, 200)}`); }
}

async function fetchTemplate(language, emailNum) {
    const url = `https://go.zappdetect.com/api/admin/dispatch/blast3/preview-public/${language}?key=${PREVIEW_KEY}&emailNum=${emailNum}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`preview ${language} ${emailNum} HTTP ${r.status}`);
    return r.text();
}

// ----- DB helpers -----

async function withDb(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    try { return await fn(c); } finally { await c.end(); }
}

async function ensureAssetsTable(c) {
    await c.query(`
        CREATE TABLE IF NOT EXISTS blast_assets_v3_full (
            language VARCHAR(8) NOT NULL,
            email_num INTEGER NOT NULL,
            list_id INTEGER,
            message_id INTEGER,
            campaign_id INTEGER,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW(),
            PRIMARY KEY (language, email_num)
        );
    `);
}

async function loadAssets(c) {
    await ensureAssetsTable(c);
    const r = await c.query(`SELECT language, email_num, list_id, message_id, campaign_id FROM blast_assets_v3_full ORDER BY language, email_num`);
    const map = { en: {}, es: {} };
    for (const row of r.rows) {
        if (!map[row.language]) continue;
        map[row.language][row.email_num] = { listId: row.list_id, messageId: row.message_id, campaignId: row.campaign_id };
    }
    return map;
}

async function saveAsset(c, language, emailNum, listId, messageId, campaignId) {
    await c.query(`
        INSERT INTO blast_assets_v3_full (language, email_num, list_id, message_id, campaign_id, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (language, email_num) DO UPDATE
        SET list_id = $3, message_id = $4, campaign_id = $5, updated_at = NOW()
    `, [language, emailNum, listId, messageId, campaignId]);
}

// ----- create assets -----

async function createListIfMissing(language, existingListId) {
    if (existingListId) return existingListId;
    const senderInfo = language === 'en'
        ? { url: 'https://xaimonitor.com', reminder: 'You signed up for ZapSpy phone-number monitoring.' }
        : { url: 'https://zapspy.ai', reminder: 'Te registraste en el servicio de monitoreo ZapSpy.ai.' };
    const created = await acService.apiRequest('POST', 'lists', {
        list: {
            name: LIST_NAMES[language],
            stringid: LIST_NAMES[language].toLowerCase().replace(/[^a-z0-9]/g, '-'),
            sender_url: senderInfo.url,
            sender_reminder: senderInfo.reminder,
        },
    });
    const listId = created?.list?.id;
    if (!listId) throw new Error(`Failed to create AC list ${language}: ${JSON.stringify(created).slice(0, 300)}`);
    return parseInt(listId, 10);
}

async function createMessage(language, emailNum, listId) {
    const html = await fetchTemplate(language, emailNum);
    const subject = SUBJECTS[language][emailNum];
    // Usando xaimonitor.com que tem boa reputação (emails chegam em Promoções, não spam)
    const FROM_EMAIL = 'noreply@xaimonitor.com';
    const FROM_NAME = 'ZapSpy.ai';
    const payload = {
        format: 'html',
        subject,
        fromemail: FROM_EMAIL,
        fromname: FROM_NAME,
        reply2: FROM_EMAIL,
        priority: '0',
        charset: 'utf-8',
        encoding: 'quoted-printable',
        html,
        textcopy: '',
    };
    payload[`p[${listId}]`] = String(listId);
    const r = await acPost('message_add', payload);
    if (!r || r.result_code === 0 || !r.id) {
        throw new Error(`message_add failed lang=${language} num=${emailNum}: ${r?.result_message || JSON.stringify(r).slice(0, 300)}`);
    }
    return parseInt(r.id, 10);
}

async function createCampaign(language, emailNum, listId, messageId) {
    const sdate = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const payload = {
        type: 'single',
        name: CAMPAIGN_NAME(language, emailNum),
        sdate,
        status: '0',
        public: '1',
        tracklinks: 'all',
        tracklinksanalytics: '0',
        trackreads: '1',
        trackreadsanalytics: '0',
        htmlunsub: '1',
        textunsub: '1',
    };
    payload[`p[${listId}]`] = String(listId);
    payload[`m[${messageId}]`] = '100';
    const r = await acPost('campaign_create', payload);
    if (!r || r.result_code === 0 || !r.id) {
        throw new Error(`campaign_create failed lang=${language} num=${emailNum}: ${r?.result_message || JSON.stringify(r).slice(0, 300)}`);
    }
    return parseInt(r.id, 10);
}

async function modeCreateAssets() {
    // --force recria mesmo se ja existir; --lang/--num restringem a 1 asset.
    const force = !!flags.force;
    const onlyLang = flags.lang || null;
    const onlyNum = flags.num ? parseInt(flags.num, 10) : null;
    await withDb(async c => {
        const map = await loadAssets(c);
        for (const language of ['en', 'es']) {
            if (onlyLang && language !== onlyLang) continue;
            console.log(`\n━━━ ${language.toUpperCase()} ━━━`);
            // share 1 list per language
            let listId = map[language][1]?.listId || map[language][2]?.listId || map[language][3]?.listId || null;
            listId = await createListIfMissing(language, listId);
            console.log(`  list_id = ${listId}`);

            // EN has email#4 (coupon $27 one-off). ES#4 = re-engajamento "sigue guardado".
            let nums = [1, 2, 3, 4];
            if (onlyNum) nums = nums.filter(n => n === onlyNum);
            for (const num of nums) {
                if (!force && map[language][num]?.campaignId) {
                    console.log(`  email#${num} ✓ already exists (cid=${map[language][num].campaignId} mid=${map[language][num].messageId})`);
                    // ensure list_id is in the row (in case it was missing)
                    await saveAsset(c, language, num, listId, map[language][num].messageId, map[language][num].campaignId);
                    continue;
                }
                const messageId = await createMessage(language, num, listId);
                const campaignId = await createCampaign(language, num, listId, messageId);
                await saveAsset(c, language, num, listId, messageId, campaignId);
                console.log(`  email#${num} ✓ created mid=${messageId} cid=${campaignId}`);
                // small spacing
                await new Promise(r => setTimeout(r, 400));
            }
        }
    });
    console.log('\n✓ assets prontos. Use mode "test-all --email=..." para validar render.');
}

async function modeShowAssets() {
    await withDb(async c => {
        const map = await loadAssets(c);
        console.table([
            ...['en', 'es'].flatMap(lang =>
                [1, 2, 3].map(num => ({
                    language: lang, email_num: num,
                    list_id: map[lang][num]?.listId ?? null,
                    message_id: map[lang][num]?.messageId ?? null,
                    campaign_id: map[lang][num]?.campaignId ?? null,
                }))
            )
        ]);
    });
}

// ----- send (test or mass) -----

async function sendOne(target, language, emailNum, assetMap) {
    const asset = assetMap[language]?.[emailNum];
    if (!asset?.campaignId) throw new Error(`No campaign for ${language}#${emailNum}. Run create-assets first.`);

    const contactId = await acService.syncContact(target);
    if (!contactId) throw new Error('syncContact failed');

    const result = await acGet('campaign_send', {
        email: target,
        campaignid: asset.campaignId,
        messageid: 0,
        type: 'mime',
        action: 'send',
    });
    if (result.result_code !== 1) {
        throw new Error(`campaign_send failed: ${result.result_message || JSON.stringify(result).slice(0, 200)}`);
    }
    // best-effort cleanup
    acService.fullCleanupByEmail(target).catch(() => {});
    return { campaignId: asset.campaignId };
}

async function modeTest() {
    const target = flags.email;
    const language = flags.lang;
    const emailNum = parseInt(flags.num || '1', 10);
    if (!target || !language) { console.error('Uso: --email=X --lang=en|es [--num=1|2|3]'); process.exit(1); }
    if (!['en', 'es'].includes(language)) { console.error('lang invalido'); process.exit(1); }
    if (![1, 2, 3, 4].includes(emailNum)) { console.error('num invalido'); process.exit(1); }
    if (emailNum === 4 && language !== 'en') { console.error('email#4 (cupom $27) so existe em EN'); process.exit(1); }

    await withDb(async c => {
        const map = await loadAssets(c);
        const r = await sendOne(target, language, emailNum, map);
        console.log(`✓ ${target} <- ${language}#${emailNum} cid=${r.campaignId}`);
    });
}

async function modeTestAll() {
    const target = flags.email;
    if (!target) { console.error('Uso: --email=X'); process.exit(1); }
    await withDb(async c => {
        const map = await loadAssets(c);
        const order = [
            ['en', 1, 'EN — Reverse search'],
            ['en', 2, 'EN — System notification'],
            ['en', 3, 'EN — Final purge'],
            ['es', 1, 'ES — Búsqueda inversa'],
            ['es', 2, 'ES — Notificación de sistema'],
            ['es', 3, 'ES — Aviso final'],
        ];
        for (const [lang, num, label] of order) {
            try {
                const r = await sendOne(target, lang, num, map);
                console.log(`  ✓ ${label.padEnd(35)} cid=${r.campaignId}`);
            } catch (e) {
                console.log(`  ✗ ${label.padEnd(35)} ERRO: ${e.message}`);
            }
            await new Promise(r => setTimeout(r, 1200));
        }
    });
    console.log('\n✓ done. Verifique a caixa em ~30-60s.');
}

// ----- mass send -----

function getLanguageVariants(lang) {
    if (lang === 'en') return ['en', 'ingles', 'english', 'mtz-en'];
    if (lang === 'es') return ['es', 'espanhol', 'spanish', 'mtz-es'];
    return [lang];
}

async function getAudience(c, language, emailNum, limit = null) {
    const variants = getLanguageVariants(language);
    const placeholders = variants.map((_, i) => `$${i + 1}`).join(', ');
    const params = [...variants, emailNum];
    const emailNumIdx = `$${variants.length + 1}`;
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';

    const r = await c.query(`
        WITH non_buyers AS (
            SELECT DISTINCT LOWER(l.email) AS email,
                   MAX(l.name) AS name, MAX(l.whatsapp) AS phone
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> ''
              AND l.funnel_language IN (${placeholders})
            GROUP BY LOWER(l.email)
            UNION
            SELECT DISTINCT LOWER(t.email) AS email,
                   MAX(t.name) AS name, MAX(t.phone) AS phone
            FROM transactions t
            WHERE t.email IS NOT NULL AND t.email <> ''
              AND t.funnel_language IN (${placeholders})
              AND t.status IN ('refunded','cancelled','chargeback','pending_payment','abandoned_checkout')
            GROUP BY LOWER(t.email)
        )
        SELECT nb.email, nb.name, nb.phone
        FROM non_buyers nb
        WHERE NOT EXISTS (
            SELECT 1 FROM transactions t WHERE LOWER(t.email) = nb.email AND t.status = 'approved'
        )
        AND NOT EXISTS (
            SELECT 1 FROM email_dispatch_log d
            WHERE LOWER(d.email) = nb.email
              AND d.category = 'blast_recovery_v3'
              AND d.language = '${language}'
              AND d.email_num = ${emailNumIdx}
        )
        ${limitClause}
    `, params);
    return r.rows;
}

async function logSent(c, email, language, emailNum, batchId, sent) {
    const status = sent ? 'sent' : 'error';
    const sentAt = sent ? 'NOW()' : 'NULL';
    await c.query(`
        INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
        VALUES ($1, 'blast_recovery_v3', $2, $3, '${status}', $4, NOW(), ${sentAt})
        ON CONFLICT (email, category, language, email_num) DO UPDATE
        SET status='${status}', batch_id=$4, ${sent ? "sent_at=NOW()" : "sent_at=email_dispatch_log.sent_at"}
    `, [email, language, emailNum, batchId]).catch(() => {});
}

async function modeSend() {
    const language = flags.lang;
    const emailNum = parseInt(flags.num || '1', 10);
    const limit = flags.limit ? parseInt(flags.limit, 10) : null;
    const dryRun = !!flags['dry-run'];
    const concurrency = Math.max(1, parseInt(flags.concurrency || '4', 10));
    const delayMs = Math.max(100, parseInt(flags.delay || '250', 10));

    if (!['en', 'es'].includes(language)) { console.error('--lang=en|es'); process.exit(1); }
    if (![1, 2, 3, 4].includes(emailNum)) { console.error('--num=1|2|3|4'); process.exit(1); }
    if (emailNum === 4 && language !== 'en') { console.error('email#4 (cupom $27) so existe em EN'); process.exit(1); }

    await withDb(async c => {
        const map = await loadAssets(c);
        const asset = map[language]?.[emailNum];
        if (!asset?.campaignId) { console.error(`Run create-assets first.`); process.exit(1); }

        const audience = await getAudience(c, language, emailNum, limit);
        if (audience.length === 0) { console.log('No leads to send.'); return; }

        const batchId = `blast_v3_email${emailNum}_${Date.now()}_${language}`;
        console.log(`▶ Wave 3 ${language.toUpperCase()} #${emailNum} → ${audience.length} leads · batch=${batchId} · dryRun=${dryRun}`);
        console.log(`  campaign_id=${asset.campaignId} · subject="${SUBJECTS[language][emailNum]}"`);

        // Contadores de envio + cleanup (unsubscribe-only — sem DELETE pra evitar limite do AC)
        let sent = 0, failed = 0;
        let cleanupOk = 0, cleanupFail = 0, cleanupInflight = 0;
        const sentEmails = [];
        const t0 = Date.now();
        const CONCURRENCY = concurrency;
        const DELAY_MS = delayMs;
        let i = 0;
        console.log(`  concurrency=${CONCURRENCY} · delay=${DELAY_MS}ms · rate=~${(1000/DELAY_MS*CONCURRENCY).toFixed(1)}/s`);

        function fireCleanup(email) {
            cleanupInflight++;
            acService.unsubscribeOnlyByEmail(email)
                .then(ok => { ok ? cleanupOk++ : cleanupFail++; })
                .catch(() => { cleanupFail++; })
                .finally(() => { cleanupInflight--; });
        }

        const listId = asset.listId;

        async function worker() {
            while (i < audience.length) {
                const idx = i++;
                const lead = audience[idx];
                try {
                    if (!dryRun) {
                        // 1. Sync contact (cria ou atualiza) - com retry
                        let contactId = null;
                        for (let attempt = 1; attempt <= 3 && !contactId; attempt++) {
                            contactId = await acService.syncContact(lead.email, lead.name, lead.phone);
                            if (!contactId && attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt));
                        }
                        if (!contactId) throw new Error('syncContact failed after 3 attempts');

                        // 2. Re-subscribe to list (contatos foram removidos para liberar espaço)
                        if (listId) {
                            let subOk = false;
                            for (let attempt = 1; attempt <= 3 && !subOk; attempt++) {
                                subOk = await acService.subscribeToList(contactId, listId);
                                if (!subOk && attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt));
                            }
                            if (!subOk) throw new Error('subscribeToList failed');
                        }

                        // 3. Send email via API v1
                        const result = await acGet('campaign_send', {
                            email: lead.email,
                            campaignid: asset.campaignId,
                            messageid: 0,
                            type: 'mime',
                            action: 'send',
                        });
                        if (result.result_code !== 1) throw new Error(result.result_message || 'campaign_send failed');
                        
                        // 4. Cleanup - remove da lista para liberar espaço
                        fireCleanup(lead.email);
                    }
                    await logSent(c, lead.email, language, emailNum, batchId, true);
                    sentEmails.push(lead.email);
                    sent++;
                } catch (e) {
                    failed++;
                    if (failed <= 5) console.log(`    ✗ ${lead.email}: ${e.message}`);
                    await logSent(c, lead.email, language, emailNum, batchId, false);
                }
                if ((sent + failed) % 100 === 0) {
                    const elapsed = (Date.now() - t0) / 1000;
                    const rate = ((sent + failed) / elapsed).toFixed(1);
                    const remaining = audience.length - (sent + failed);
                    const etaMin = rate > 0 ? Math.round(remaining / rate / 60) : '?';
                    console.log(`    progress: ${sent}/${audience.length} sent · ${failed} fail · ${rate}/s · ETA ~${etaMin}min · cleanup ${cleanupOk}✓/${cleanupFail}✗`);
                }
                await new Promise(r => setTimeout(r, DELAY_MS));
            }
        }
        await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

        // Aguarda cleanups in-flight terminarem (max 90s pra nao travar)
        console.log(`\n  → Aguardando ${cleanupInflight} cleanups em voo...`);
        const cleanupT0 = Date.now();
        while (cleanupInflight > 0 && Date.now() - cleanupT0 < 90000) {
            await new Promise(r => setTimeout(r, 1000));
        }

        const totalMs = Date.now() - t0;
        const finalRate = (sent / (totalMs / 1000)).toFixed(1);
        console.log(`\n✓ ${language.toUpperCase()} #${emailNum} done`);
        console.log(`  sent=${sent} · failed=${failed} · time=${(totalMs / 1000).toFixed(0)}s · rate=${finalRate}/s`);
        console.log(`  cleanup (unsubscribe-only): ${cleanupOk}✓ / ${cleanupFail}✗ (de ${sentEmails.length} envios)`);
    });
}

// ----- dispatcher -----

(async () => {
    if (mode === 'create-assets') return modeCreateAssets();
    if (mode === 'show-assets') return modeShowAssets();
    if (mode === 'test') return modeTest();
    if (mode === 'test-all') return modeTestAll();
    if (mode === 'send') return modeSend();
    console.error('modo invalido:', mode);
    process.exit(1);
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
