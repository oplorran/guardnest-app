'use strict';
// READ-ONLY. O ActiveCampaign sobreviveu a migracao emergencial pra Render (28/ago)?
// Ele fazia ~US$1.318/dia e zerou em 29/ago.
const https = require('https');
const KEY = process.env.RENDER_API_KEY;
const api = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + KEY, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d);
        r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(r.statusCode + ' ' + b.slice(0, 200))); } });
    }).on('error', rej);
});
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));

(async () => {
    const servicos = await api('/v1/services?limit=50');
    const lista = (Array.isArray(servicos) ? servicos : []).map(x => x.service || x).filter(Boolean);
    t('SERVICOS na Render');
    lista.forEach(s => console.log('   ' + s.name + '  (' + s.type + ')  id=' + s.id));

    const web = lista.find(s => s.name === 'zapspy-funnel');
    if (!web) return console.log('\n   nao achei o zapspy-funnel');

    const envs = await api(`/v1/services/${web.id}/env-vars?limit=100`);
    const vars = (Array.isArray(envs) ? envs : []).map(x => x.envVar || x).filter(v => v && v.key);

    t('VARIAVEIS do ActiveCampaign em ' + web.name);
    const ac = vars.filter(v => /AC_|ACTIVE/i.test(v.key));
    if (!ac.length) console.log('   >>> NENHUMA variavel de ActiveCampaign no servico <<<');
    ac.forEach(v => {
        const val = String(v.value || '');
        console.log('   ' + v.key + ' = ' + (val ? val.slice(0, 12) + '... (' + val.length + ' chars)' : '(VAZIO)'));
    });

    t('INTERRUPTORES dos motores (valor real — nao sao segredo)');
    vars.filter(v => /_AUTO$|^NUDGE_|^BLAST_|MAX$|PCT$/i.test(v.key))
        .sort((a, b) => a.key.localeCompare(b.key))
        .forEach(v => {
            const val = String(v.value ?? '');
            const off = /^(0|false|off|no)$/i.test(val.trim()) || val.trim() === '';
            console.log('   ' + v.key.padEnd(28) + ' = ' + (val || '(vazio)') + (off ? '   <<< DESLIGADO' : ''));
        });

    t('TOTAL de variaveis no servico: ' + vars.length);
    console.log('   (se estiver muito abaixo do esperado, a migracao perdeu env vars)');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
