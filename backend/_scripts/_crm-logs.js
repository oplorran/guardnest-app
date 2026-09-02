'use strict';
// READ-ONLY. Linhas do CRM (auto-resposta, insight, IA) nos logs de runtime da Render.
const KEY = process.env.RENDER_API_KEY;
const SVC = 'srv-da8u8dlg1s2s738jp2v0';
const MIN = Number(process.argv[2] || 60);
(async () => {
    const s = await fetch(`https://api.render.com/v1/services/${SVC}`, { headers: { Authorization: 'Bearer ' + KEY } }).then((r) => r.json());
    const owner = s.ownerId || (s.service && s.service.ownerId);
    const fim = Date.now(), ini = fim - MIN * 60 * 1000;
    let cursor = fim, total = 0;
    for (let pag = 0; pag < 15 && cursor > ini; pag++) {
        const u = `https://api.render.com/v1/logs?ownerId=${owner}&resource=${SVC}&type=app&startTime=${new Date(ini).toISOString()}&endTime=${new Date(cursor).toISOString()}&limit=100&direction=backward`;
        const j = await fetch(u, { headers: { Authorization: 'Bearer ' + KEY } }).then((r) => r.json());
        const linhas = (j && j.logs) || [];
        if (!linhas.length) break;
        linhas.filter((l) => /crm/i.test(l.message)).reverse().forEach((l) => { total++; console.log((l.timestamp || '').slice(11, 19) + ' ' + l.message.slice(0, 200)); });
        const maisAntiga = new Date(linhas[linhas.length - 1].timestamp).getTime();
        if (maisAntiga >= cursor) break;
        cursor = maisAntiga - 1;
    }
    console.log(`(${total} linhas do CRM nos últimos ${MIN} min)`);
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
