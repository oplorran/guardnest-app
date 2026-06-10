/* eslint-disable */
/**
 * Disparo "espelho" pra emails de teste — usa o MESMO campaignId do batch
 * de massa (= comportamento idêntico em termos de sender/copy/headers no
 * ActiveCampaign). Diferente da rota /test (que cria message_add nova).
 *
 * Uso:
 *   railway run -- node backend/_scripts/blast-v3-mirror.js \
 *     --lang=en --num=1 --emails=a@gmail.com,b@gmail.com
 */
const { Client } = require('pg');
const acService = require('../src/services/activecampaign');
const { AC_API_URL, AC_API_KEY } = require('../src/config');

const args = Object.fromEntries(
    process.argv.slice(2)
        .filter(a => a.startsWith('--'))
        .map(a => a.replace(/^--/, '').split('='))
        .map(([k, v]) => [k, v ?? true])
);

const lang = args.lang || 'en';
const emailNum = parseInt(args.num || '1', 10);
const emails = (args.emails || '').split(',').map(s => s.trim()).filter(Boolean);

if (!emails.length) {
    console.error('Pass --emails=a@gmail.com,b@gmail.com');
    process.exit(1);
}

async function acGet(action, params) {
    const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: 'json', ...params });
    const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`, { method: 'GET' });
    const t = await r.text();
    try { return JSON.parse(t); } catch { return { result_code: 0, result_message: 'invalid json: ' + t.substring(0, 200) }; }
}

(async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const r = await c.query(
        `SELECT campaign_id FROM blast_assets_v3_full WHERE language=$1 AND email_num=$2 LIMIT 1`,
        [lang, emailNum]
    );
    await c.end();
    const campaignId = r.rows?.[0]?.campaign_id;
    if (!campaignId) { console.error(`No campaignId for ${lang}#${emailNum}`); process.exit(1); }

    console.log(`Mirror dispatch · lang=${lang} num=${emailNum} campaignId=${campaignId}`);
    console.log(`Emails: ${emails.length}\n`);

    for (const email of emails) {
        process.stdout.write(`  → ${email} ... `);
        try {
            const cid = await acService.syncContact(email);
            if (!cid) throw new Error('syncContact returned null');
            const send = await acGet('campaign_send', {
                email, campaignid: campaignId, messageid: 0, type: 'mime', action: 'send'
            });
            if (send.result_code !== 1) throw new Error(send.result_message || 'send failed');
            console.log('SENT');
            // unsubscribe imediato pra nao bater limite
            acService.unsubscribeOnlyByEmail(email).catch(() => {});
        } catch (e) {
            console.log('FAIL ·', e.message);
        }
        await new Promise(r => setTimeout(r, 400));
    }
    console.log('\nDone. Check your inboxes/spam.');
})().catch(e => { console.error('FATAL:', e); process.exit(1); });
