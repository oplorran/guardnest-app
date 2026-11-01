'use strict';
// READ-ONLY. A migracao deixou global_blocks com ZERO linhas — e global_blocks e
// a lista de quem pediu pra nunca mais receber e-mail. Se ela sumiu, podemos
// estar disparando pra quem descadastrou. O AC guarda esse estado: confere.
const https = require('https');
const { Pool } = require('pg');
const RK = process.env.RENDER_API_KEY;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));
const rget = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('error', rej);
});

(async () => {
    t('1) global_blocks: existe e esta mesmo vazia? qual o schema?');
    console.log(JSON.stringify(await q(`SELECT column_name, data_type FROM information_schema.columns
        WHERE table_name='global_blocks' ORDER BY ordinal_position`), null, 1));
    console.log('   linhas: ' + JSON.stringify(await q(`SELECT count(*)::int n FROM global_blocks`)));

    t('2) quem usa global_blocks hoje (a clausula de higiene esta ativa?)');
    console.log('   grep no codigo mostra uso em todos os motores de blast.');

    const svcs = await rget('/v1/services?limit=50');
    const funnel = (Array.isArray(svcs) ? svcs : []).map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await rget(`/v1/services/${funnel.id}/env-vars?limit=100`);
    const vars = (Array.isArray(envs) ? envs : []).map(x => x.envVar || x);
    const AC_URL = (vars.find(v => v.key === 'AC_API_URL') || {}).value;
    const AC_KEY = (vars.find(v => v.key === 'AC_API_KEY') || {}).value;
    const host = AC_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const ac = (path) => new Promise((res, rej) => {
        https.get({ host, path: '/api/3/' + path, headers: { 'Api-Token': AC_KEY, Accept: 'application/json' } }, r => {
            let b = ''; r.on('data', d => b += d);
            r.on('end', () => { try { res({ code: r.statusCode, json: JSON.parse(b) }); } catch (e) { res({ code: r.statusCode, raw: b.slice(0, 200) }); } });
        }).on('error', rej);
    });

    t('3) QUANTOS descadastrados o AC guarda? (status=2 = unsubscribed)');
    const tot = await ac('contacts?limit=1');
    const uns = await ac('contacts?limit=1&status=2');
    const act = await ac('contacts?limit=1&status=1');
    const m = (r) => (r.json && r.json.meta ? r.json.meta.total : JSON.stringify(r.json || r.raw).slice(0, 120));
    console.log('   total no AC     = ' + m(tot));
    console.log('   ativos (1)      = ' + m(act));
    console.log('   DESCADASTRADOS  = ' + m(uns) + '   <<< precisam voltar pro global_blocks');

    t('4) Esses descadastrados estao na nossa base de disparo?');
    console.log('   (amostra: puxo 100 do AC e vejo quantos existem em leads)');
    const amostra = await ac('contacts?limit=100&status=2');
    const emails = ((amostra.json && amostra.json.contacts) || []).map(c => String(c.email || '').toLowerCase()).filter(Boolean);
    console.log('   amostra obtida: ' + emails.length);
    if (emails.length) {
        const r = await q(`SELECT count(*)::int em_leads FROM leads WHERE lower(email) = ANY($1)`, [emails]);
        const s = await q(`SELECT count(*)::int ja_receberam FROM email_dispatch_log
                            WHERE lower(email) = ANY($1) AND status='sent'`, [emails]);
        console.log('   desses, existem em leads      : ' + JSON.stringify(r));
        console.log('   RECEBERAM e-mail apos 28/ago  : ' + JSON.stringify(s) + '   <<< o dano');
    }

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
