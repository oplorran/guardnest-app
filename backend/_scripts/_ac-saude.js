'use strict';
// READ-ONLY. Os dois motores do AC estao com o interruptor em 0:
//   BLAST_INSTA_LAUNCH_AUTO=0  -> matou src ac_blast_insta   (74 vendas/4d no pico)
//   BLAST_AUTO=0               -> matou src ActiveCampaign   (23 vendas/4d no pico)
// A conta do AC ainda esta viva e com base pra religar?
const https = require('https');
const RK = process.env.RENDER_API_KEY;
const rget = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('error', rej);
});
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));

(async () => {
    const svcs = await rget('/v1/services?limit=50');
    const funnel = (Array.isArray(svcs) ? svcs : []).map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await rget(`/v1/services/${funnel.id}/env-vars?limit=100`);
    const vars = (Array.isArray(envs) ? envs : []).map(x => x.envVar || x);
    const get = (k) => (vars.find(v => v.key === k) || {}).value;

    const AC_URL = get('AC_API_URL'), AC_KEY = get('AC_API_KEY');
    if (!AC_URL || !AC_KEY) return console.log('sem credenciais AC');

    const host = AC_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const ac = (path) => new Promise((res, rej) => {
        https.get({ host, path: '/api/3/' + path, headers: { 'Api-Token': AC_KEY, Accept: 'application/json' } }, r => {
            let b = ''; r.on('data', d => b += d);
            r.on('end', () => { try { res({ code: r.statusCode, json: JSON.parse(b) }); } catch (e) { res({ code: r.statusCode, raw: b.slice(0, 300) }); } });
        }).on('error', rej);
    });

    t('1) A CONTA do ActiveCampaign responde? (' + host + ')');
    const me = await ac('users/me');
    console.log('   HTTP ' + me.code);
    if (me.json && me.json.user) console.log('   usuario=' + me.json.user.email + '  ok');
    else console.log('   resposta: ' + JSON.stringify(me.json || me.raw).slice(0, 300));

    t('2) QUANTOS contatos ainda existem la (a base pra religar)');
    const c = await ac('contacts?limit=1');
    console.log('   HTTP ' + c.code + '   total=' + (c.json && c.json.meta ? c.json.meta.total : '?'));

    t('3) LISTAS e tamanhos');
    const l = await ac('lists?limit=20');
    if (l.json && l.json.lists) l.json.lists.forEach(x => console.log('   ' + x.name + '  (id ' + x.id + ')'));
    else console.log('   ' + JSON.stringify(l.json || l.raw).slice(0, 200));

    t('4) ULTIMA campanha enviada pelo AC (quando o motor parou de verdade)');
    const camp = await ac('campaigns?limit=8&orders[sdate]=DESC');
    if (camp.json && camp.json.campaigns) {
        camp.json.campaigns.forEach(x => console.log('   ' + (x.sdate || x.cdate || '?').slice(0, 16) + '  ' + (x.name || '').slice(0, 45) + '  status=' + x.status));
    } else console.log('   ' + JSON.stringify(camp.json || camp.raw).slice(0, 200));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
