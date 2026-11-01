'use strict';
// READ-ONLY. Formato do relatorio de descadastro por campanha (API v1 do AC).
const RK = process.env.RENDER_API_KEY;
(async () => {
    const H = { Authorization: 'Bearer ' + RK, Accept: 'application/json' };
    const svcs = await (await fetch('https://api.render.com/v1/services?limit=50', { headers: H })).json();
    const funnel = svcs.map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await (await fetch(`https://api.render.com/v1/services/${funnel.id}/env-vars?limit=100`, { headers: H })).json();
    const vars = envs.map(x => x.envVar || x);
    const AC_URL = vars.find(v => v.key === 'AC_API_URL').value, AC_KEY = vars.find(v => v.key === 'AC_API_KEY').value;
    const v1 = async (action, params) => {
        const qs = new URLSearchParams({ api_key: AC_KEY, api_action: action, api_output: 'json', ...params });
        return (await fetch(`${AC_URL}/admin/api.php?${qs}`)).json();
    };
    // pega as campanhas com mais descadastros (todas as paginas) e testa nelas
    const todas = [];
    for (let off = 0; off < 1000; off += 100) {
        const r = await (await fetch(`${AC_URL}/api/3/campaigns?limit=100&offset=${off}`, { headers: { 'Api-Token': AC_KEY } })).json();
        const c = r.campaigns || []; todas.push(...c); if (c.length < 100) break;
    }
    const top = todas.filter(c => +c.unsubscribes > 0).sort((a, b) => +b.unsubscribes - +a.unsubscribes);
    console.log('campanhas com descadastro: ' + top.length + ' | soma: ' + top.reduce((s, c) => s + +c.unsubscribes, 0));
    top.slice(0, 8).forEach(c => console.log('   id=' + c.id + '  unsub=' + String(c.unsubscribes).padStart(6) + '  ' + (c.sdate || '').slice(0, 10) + '  ' + c.name.slice(0, 50)));
    for (const campaignid of [top[0].id, top[1].id, '434']) {
        const r = await v1('campaign_report_unsubscription_list', { campaignid, page: '1' });
        const chaves = Object.keys(r);
        const itens = chaves.filter(k => /^\d+$/.test(k)).map(k => r[k]);
        console.log(`\ncampanha ${campaignid}: result_code=${r.result_code} result_message=${r.result_message} itens_pag1=${itens.length}`);
        if (itens[0]) console.log('   exemplo: ' + JSON.stringify(itens[0]).slice(0, 300));
        console.log('   chaves nao numericas: ' + chaves.filter(k => !/^\d+$/.test(k)).join(', '));
    }
    // totais de descadastro por campanha via v3 (ja sabemos que vem preenchido)
    const r3 = await (await fetch(`${AC_URL}/api/3/campaigns?limit=100&orders[sdate]=DESC`, { headers: { 'Api-Token': AC_KEY } })).json();
    const comUnsub = (r3.campaigns || []).filter(c => +c.unsubscribes > 0);
    console.log('\ncampanhas (1a pagina de 100) com unsubscribes>0: ' + comUnsub.length);
    comUnsub.slice(0, 5).forEach(c => console.log('   id=' + c.id + '  unsub=' + c.unsubscribes + '  ' + c.name.slice(0, 50)));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
