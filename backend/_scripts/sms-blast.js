/* eslint-disable */
/**
 * SMS Recovery Blast — disparo de SMS via Twilio, espelhando o blast de email.
 *
 * Foco do 1º teste: mercados que NÃO exigem registro prévio (A2P 10DLC dos EUA).
 * Por padrão mira LatAm + Emergentes (exclui NA/US-CA). EN/ES conforme o funil.
 *
 * Modos:
 *   audience   Dry-run puro (NÃO precisa de credenciais Twilio). Mostra a
 *              audiência elegível por região/idioma, um exemplo renderizado da
 *              mensagem e a estimativa de custo. Use para validar antes de assinar.
 *   test       Envia 1 SMS para um número (--to=+5511999999999 --lang=en).
 *   send       Dispara em massa (--limit=N, --regions=LATAM,EMERG, --dry-run,
 *              --concurrency, --delay).
 *
 * Env necessárias para test/send (não para audience):
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN
 *   TWILIO_FROM  (número comprado, formato +1...)  OU  TWILIO_MESSAGING_SERVICE_SID
 *
 * Exemplos:
 *   railway run -- node backend/_scripts/sms-blast.js audience
 *   railway run -- node backend/_scripts/sms-blast.js test --to=+55XX... --lang=es
 *   railway run -- node backend/_scripts/sms-blast.js send --limit=500 --dry-run
 *   railway run -- node backend/_scripts/sms-blast.js send --regions=LATAM,EMERG --limit=2000
 */

const { Client } = require('pg');

// ───────────────────────────── args ─────────────────────────────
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
if (!mode || !['audience', 'test', 'send'].includes(mode)) {
    console.error('Uso: node sms-blast.js <audience|test|send> [--flags]');
    process.exit(1);
}

// ───────────────────────────── config ───────────────────────────
const CATEGORY = 'sms_recovery_v1';
const SHORTLINK_BASE = 'https://go.zappdetect.com/r/';
// Mensagem curta (GSM-7, cabe em 1 segmento). O ES evita acentos á/í/ó/ú de
// propósito — se entrar um, o SMS vira UCS-2 (70 chars/seg) e dobra o custo.
const COPY = {
    en: (name, link) =>
        `ZapSpy: the report on the number you searched is still saved. See what we found: ${link} reply STOP to opt out`,
    es: (name, link) =>
        `ZapSpy: el reporte del numero que buscaste sigue guardado. Mira lo que encontramos: ${link} responde STOP para salir`,
};

// custo aprox USD/SMS (2026) por região — só para estimativa no dry-run.
const SMS_RATE = { NA: 0.0079, LATAM: 0.045, EU: 0.060, EMERG: 0.030, OTHER: 0.050 };

// ISO2 -> DDI (código de país) para normalização E.164 dos principais mercados.
const ISO_DDI = {
    US: '1', CA: '1', MX: '52', AR: '54', CL: '56', CO: '57', PE: '51', BR: '55',
    EC: '593', GT: '502', VE: '58', BO: '591', PY: '595', UY: '598', DO: '1',
    GB: '44', ES: '34', FR: '33', IT: '39', DE: '49', PT: '351', NL: '31',
    NG: '234', ZA: '27', GH: '233', KE: '254', IN: '91', PH: '63', ID: '62',
    PK: '92', BD: '880', EG: '20', MA: '212', AU: '61', NZ: '64',
};

function regionOf(cc) {
    if (!cc) return 'OTHER';
    const v = cc.trim().toUpperCase();
    const NA = ['+1', 'US', 'CA'];
    const LATAM = ['+52', 'MX', '+54', 'AR', '+56', 'CL', '+57', 'CO', '+51', 'PE', '+55', 'BR', '+593', 'EC', '+502', 'GT', '+58', 'VE', '+591', 'BO', '+595', 'PY', '+598', 'UY', 'DO'];
    const EU = ['+44', 'GB', '+34', 'ES', '+33', 'FR', '+39', 'IT', '+49', 'DE', '+351', 'PT', '+31', 'NL'];
    const EMERG = ['+234', 'NG', '+27', 'ZA', '+233', 'GH', '+254', 'KE', '+91', 'IN', '+63', 'PH', '+62', 'ID', '+92', 'PK', '+880', 'BD', '+20', 'EG', '+212', 'MA'];
    if (NA.includes(v)) return 'NA';
    if (LATAM.includes(v)) return 'LATAM';
    if (EU.includes(v)) return 'EU';
    if (EMERG.includes(v)) return 'EMERG';
    return 'OTHER';
}

// Normaliza para E.164 (+DDI...). Retorna null se não der pra formatar com confiança.
function toE164(raw, countryCode) {
    if (!raw) return null;
    const hadPlus = String(raw).trim().startsWith('+');
    let digits = String(raw).replace(/[^0-9]/g, '');
    if (!digits) return null;
    digits = digits.replace(/^0+/, ''); // tira zeros à esquerda (trunk local)

    // DDI esperado a partir do country_code (aceita '+NN' ou ISO2)
    let ddi = null;
    if (countryCode) {
        const cc = countryCode.trim().toUpperCase();
        if (cc.startsWith('+')) ddi = cc.replace(/[^0-9]/g, '');
        else if (ISO_DDI[cc]) ddi = ISO_DDI[cc];
    }

    if (ddi && digits.startsWith(ddi)) {
        // já tem DDI embutido
    } else if (ddi) {
        digits = ddi + digits; // prefixa DDI
    } else if (hadPlus) {
        // veio com + mas sem country_code conhecido; confia no que tem
    } else if (digits.length < 11) {
        return null; // provavelmente local sem DDI e não sabemos o país
    }

    if (digits.length < 8 || digits.length > 15) return null;
    return '+' + digits;
}

function langOf(funnelLanguage) {
    const v = (funnelLanguage || '').toLowerCase();
    if (['es', 'espanhol', 'spanish', 'mtz-es'].includes(v)) return 'es';
    return 'en'; // default e demais idiomas caem em EN no teste internacional
}

// Código curto (base62 sem caracteres ambíguos) para o link do SMS.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
function genCode(n = 7) {
    let s = '';
    for (let i = 0; i < n; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
}
async function createShortLink(c, { email, name, lang }) {
    for (let attempt = 0; attempt < 6; attempt++) {
        const code = genCode();
        const r = await c.query(
            `INSERT INTO sms_links (code, email, name, language) VALUES ($1,$2,$3,$4)
             ON CONFLICT (code) DO NOTHING RETURNING code`,
            [code, email, name || null, lang]
        );
        if (r.rows.length) return code;
    }
    throw new Error('não gerou código curto único');
}

// ───────────────────────────── DB ───────────────────────────────
async function withDb(fn) {
    const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await c.connect();
    try { return await fn(c); } finally { await c.end(); }
}

async function ensureTable(c) {
    await c.query(`
        CREATE TABLE IF NOT EXISTS sms_dispatch_log (
            id SERIAL PRIMARY KEY,
            email VARCHAR(255),
            phone VARCHAR(32),
            category VARCHAR(64) NOT NULL,
            language VARCHAR(8),
            region VARCHAR(16),
            status VARCHAR(16) NOT NULL,
            batch_id VARCHAR(128),
            provider_sid VARCHAR(64),
            error TEXT,
            created_at TIMESTAMP DEFAULT NOW(),
            sent_at TIMESTAMP,
            UNIQUE (email, category)
        );
    `);
}

async function ensureLinksTable(c) {
    await c.query(`
        CREATE TABLE IF NOT EXISTS sms_links (
            code VARCHAR(16) PRIMARY KEY,
            email VARCHAR(255),
            name VARCHAR(255),
            language VARCHAR(8),
            clicks INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT NOW(),
            last_click_at TIMESTAMP
        );
    `);
}

async function logSms(c, { email, phone, language, region, status, batchId, sid, error }) {
    await c.query(`
        INSERT INTO sms_dispatch_log (email, phone, category, language, region, status, batch_id, provider_sid, error, sent_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,${status === 'sent' ? 'NOW()' : 'NULL'})
        ON CONFLICT (email, category) DO UPDATE
        SET status=$6, phone=$2, region=$5, batch_id=$7, provider_sid=$8, error=$9,
            sent_at=${status === 'sent' ? 'NOW()' : 'sms_dispatch_log.sent_at'}
    `, [email, phone, CATEGORY, language, region, status, batchId, sid || null, error || null]).catch(() => {});
}

// Candidatos: não-compradores com whatsapp, ainda não contatados por SMS nesta categoria.
async function getCandidates(c, limit = null) {
    const limitClause = limit ? `LIMIT ${parseInt(limit, 10)}` : '';
    const digits = `regexp_replace(l.whatsapp, '[^0-9]', '', 'g')`;
    const r = await c.query(`
        WITH base AS (
            SELECT DISTINCT ON (LOWER(l.email))
                   LOWER(l.email) AS email,
                   l.name AS name,
                   l.whatsapp AS whatsapp,
                   l.country_code AS country_code,
                   l.funnel_language AS funnel_language
            FROM leads l
            WHERE l.email IS NOT NULL AND l.email <> ''
              AND l.whatsapp IS NOT NULL AND l.whatsapp <> ''
              AND length(${digits}) BETWEEN 8 AND 15
              AND COALESCE(l.total_spent,0)=0 AND l.first_purchase_at IS NULL
            ORDER BY LOWER(l.email), l.created_at DESC
        )
        SELECT b.* FROM base b
        WHERE NOT EXISTS (
            SELECT 1 FROM transactions t WHERE LOWER(t.email) = b.email AND t.status = 'approved'
        )
        AND NOT EXISTS (
            SELECT 1 FROM sms_dispatch_log d WHERE d.email = b.email AND d.category = '${CATEGORY}'
        )
        ${limitClause}
    `);
    return r.rows;
}

// Aplica filtro de região + normalização; devolve lista pronta pra envio + descartes.
function prepare(rows, regions) {
    const ready = [], skipped = { region: 0, phone: 0 };
    for (const row of rows) {
        const region = regionOf(row.country_code);
        if (!regions.includes(region)) { skipped.region++; continue; }
        const phone = toE164(row.whatsapp, row.country_code);
        if (!phone) { skipped.phone++; continue; }
        const lang = langOf(row.funnel_language);
        ready.push({ email: row.email, name: row.name, phone, region, lang });
    }
    return { ready, skipped };
}

// ───────────────────────────── Twilio ───────────────────────────
async function twilioSend(to, body) {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_FROM;
    const msgService = process.env.TWILIO_MESSAGING_SERVICE_SID;
    if (!sid || !token) throw new Error('TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN ausentes');
    if (!from && !msgService) throw new Error('defina TWILIO_FROM ou TWILIO_MESSAGING_SERVICE_SID');

    const params = new URLSearchParams({ To: to, Body: body });
    if (msgService) params.set('MessagingServiceSid', msgService);
    else params.set('From', from);

    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Twilio HTTP ${r.status}: ${j.message || JSON.stringify(j).slice(0, 200)}`);
    return j.sid;
}

// ───────────────────────────── modes ────────────────────────────
const fmt = (n) => Number(n).toLocaleString('en-US');
const usd = (n) => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });

async function modeAudience() {
    const regions = (flags.regions || 'LATAM,EMERG').split(',').map(s => s.trim().toUpperCase());
    await withDb(async c => {
        await ensureTable(c);
        await ensureLinksTable(c);
        const rows = await getCandidates(c, flags.limit || null);
        const { ready, skipped } = prepare(rows, regions);

        const byRegion = {}, byLang = { en: 0, es: 0 };
        let cost = 0;
        for (const r of ready) {
            byRegion[r.region] = (byRegion[r.region] || 0) + 1;
            byLang[r.lang]++;
            cost += SMS_RATE[r.region] ?? SMS_RATE.OTHER;
        }

        console.log(`\n===== DRY-RUN AUDIÊNCIA SMS (${CATEGORY}) =====`);
        console.log(`Regiões-alvo: ${regions.join(', ')}`);
        console.log(`Candidatos brutos (não-comprador, wpp válido, sem SMS prévio): ${fmt(rows.length)}`);
        console.log(`Descartados por região fora do alvo: ${fmt(skipped.region)}`);
        console.log(`Descartados por telefone não-normalizável: ${fmt(skipped.phone)}`);
        console.log(`\n✅ PRONTOS PARA ENVIO: ${fmt(ready.length)}`);
        console.log('  por região:', Object.entries(byRegion).map(([k, v]) => `${k}=${fmt(v)}`).join(' · '));
        console.log('  por idioma:', `en=${fmt(byLang.en)} · es=${fmt(byLang.es)}`);
        console.log(`\n💰 Custo estimado (1 envio): ${usd(cost)}  (~$${(cost / (ready.length || 1)).toFixed(3)}/SMS)`);

        console.log('\n--- Exemplo de mensagem renderizada (link curto) ---');
        for (const lang of ['en', 'es']) {
            const sample = ready.find(r => r.lang === lang);
            const link = SHORTLINK_BASE + 'Ab3xY7z';
            const body = COPY[lang](sample ? sample.name : '', link);
            const segs = Math.ceil(body.length / 160) || 1;
            console.log(`[${lang}] (${body.length} chars ≈ ${segs} segmento(s)):`);
            console.log(`  ${body}`);
        }
        console.log('\n(Nada foi enviado — modo audience é 100% dry-run.)');
    });
}

async function modeTest() {
    const to = flags.to;
    const lang = flags.lang === 'es' ? 'es' : 'en';
    if (!to) { console.error('Uso: test --to=+55XXXXXXXXXXX [--lang=en|es]'); process.exit(1); }
    await withDb(async c => {
        await ensureLinksTable(c);
        const code = await createShortLink(c, { email: 'test@zappdetect.com', name: '', lang });
        const link = SHORTLINK_BASE + code;
        const body = COPY[lang]('', link);
        console.log(`▶ Enviando SMS de teste para ${to} [${lang}]`);
        console.log(`  "${body}"`);
        const sid = await twilioSend(to, body);
        console.log(`✓ enviado. Twilio SID=${sid} · link=${link}`);
    });
}

async function modeSend() {
    const regions = (flags.regions || 'LATAM,EMERG').split(',').map(s => s.trim().toUpperCase());
    const limit = flags.limit ? parseInt(flags.limit, 10) : null;
    const dryRun = !!flags['dry-run'];
    const concurrency = Math.max(1, parseInt(flags.concurrency || '5', 10));
    const delayMs = Math.max(50, parseInt(flags.delay || '120', 10));

    await withDb(async c => {
        await ensureTable(c);
        await ensureLinksTable(c);
        // pega mais candidatos que o limite pois muitos são descartados por região/telefone
        const rawLimit = limit ? limit * 4 : null;
        const rows = await getCandidates(c, rawLimit);
        let { ready } = prepare(rows, regions);
        if (limit) ready = ready.slice(0, limit);
        if (ready.length === 0) { console.log('Nenhum lead elegível.'); return; }

        const batchId = `sms_${CATEGORY}_${Date.now()}`;
        console.log(`▶ SMS blast → ${fmt(ready.length)} leads · regiões=${regions.join(',')} · batch=${batchId} · dryRun=${dryRun}`);
        console.log(`  concurrency=${concurrency} · delay=${delayMs}ms`);

        let sent = 0, failed = 0, i = 0;
        const t0 = Date.now();

        async function worker() {
            while (i < ready.length) {
                const lead = ready[i++];
                try {
                    const code = dryRun ? genCode() : await createShortLink(c, { email: lead.email, name: lead.name, lang: lead.lang });
                    const link = SHORTLINK_BASE + code;
                    const body = COPY[lead.lang](lead.name, link);
                    let sid = null;
                    if (!dryRun) sid = await twilioSend(lead.phone, body);
                    await logSms(c, { email: lead.email, phone: lead.phone, language: lead.lang, region: lead.region, status: dryRun ? 'dryrun' : 'sent', batchId, sid });
                    sent++;
                } catch (e) {
                    failed++;
                    if (failed <= 5) console.log(`   ✗ ${lead.phone}: ${e.message}`);
                    await logSms(c, { email: lead.email, phone: lead.phone, language: lead.lang, region: lead.region, status: 'error', batchId, error: e.message });
                }
                if ((sent + failed) % 100 === 0) {
                    const rate = ((sent + failed) / ((Date.now() - t0) / 1000)).toFixed(1);
                    console.log(`   progress: ${sent}/${ready.length} · ${failed} fail · ${rate}/s`);
                }
                await new Promise(r => setTimeout(r, delayMs));
            }
        }
        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        const secs = ((Date.now() - t0) / 1000).toFixed(0);
        console.log(`\n✓ done · ${dryRun ? 'DRY-RUN ' : ''}enviados=${sent} · falhas=${failed} · ${secs}s`);
    });
}

// ───────────────────────────── run ──────────────────────────────
(async () => {
    if (mode === 'audience') return modeAudience();
    if (mode === 'test') return modeTest();
    if (mode === 'send') return modeSend();
})().catch(e => { console.error(e); process.exit(1); });
