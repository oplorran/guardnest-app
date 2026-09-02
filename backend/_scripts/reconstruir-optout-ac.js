'use strict';
// Recupera os descadastros REAIS perdidos com a global_blocks na migracao.
//
// Fonte: relatorio de descadastro por campanha do AC (API v1
// campaign_report_unsubscription_list). O campo unsubreason separa quem clicou
// em "descadastrar" (donotwant, toomany, notinterested, other...) da nossa
// automacao ("Unsubscribed by automation ..."), que NAO e opt-out.
//
// Grava em global_blocks (email, reason, active=true, created_by='reconstrucao-ac').
// Reversivel: DELETE FROM global_blocks WHERE created_by='reconstrucao-ac'.
//
// Uso: node _scripts/reconstruir-optout-ac.js            (simula)
//      node _scripts/reconstruir-optout-ac.js --gravar
const { Pool } = require('pg');
const GRAVAR = process.argv.includes('--gravar');
const RK = process.env.RENDER_API_KEY;
const NOSSO = /by automation|via api|api_/i;
const dorme = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
    const H = { Authorization: 'Bearer ' + RK, Accept: 'application/json' };
    const svcs = await (await fetch('https://api.render.com/v1/services?limit=50', { headers: H })).json();
    const funnel = svcs.map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await (await fetch(`https://api.render.com/v1/services/${funnel.id}/env-vars?limit=100`, { headers: H })).json();
    const vars = envs.map(x => x.envVar || x);
    const AC_URL = vars.find(v => v.key === 'AC_API_URL').value, AC_KEY = vars.find(v => v.key === 'AC_API_KEY').value;
    const v1 = async (action, params, tent = 0) => {
        const qs = new URLSearchParams({ api_key: AC_KEY, api_action: action, api_output: 'json', ...params });
        try { return await (await fetch(`${AC_URL}/admin/api.php?${qs}`)).json(); }
        catch (e) { if (tent < 4) { await dorme(2000); return v1(action, params, tent + 1); } return {}; }
    };

    const todas = [];
    for (let off = 0; off < 1000; off += 100) {
        const r = await (await fetch(`${AC_URL}/api/3/campaigns?limit=100&offset=${off}`, { headers: { 'Api-Token': AC_KEY } })).json();
        const c = r.campaigns || []; todas.push(...c); if (c.length < 100) break;
    }
    const alvo = todas.filter(c => +c.unsubscribes > 0).sort((a, b) => +b.unsubscribes - +a.unsubscribes);
    console.log((GRAVAR ? '>>> MODO GRAVAR' : '>>> SIMULACAO') + ` | ${alvo.length} campanhas com descadastro, soma declarada ${alvo.reduce((s, c) => s + +c.unsubscribes, 0)}\n`);

    const reais = new Map();   // email -> {reason, udate, campanha}
    const motivos = {};
    let nossos = 0, lidos = 0;
    for (const c of alvo) {
        let pag = 1, daCampanha = 0;
        for (;;) {
            const r = await v1('campaign_report_unsubscription_list', { campaignid: c.id, page: String(pag) });
            const itens = Object.keys(r).filter(k => /^\d+$/.test(k)).map(k => r[k]);
            if (!itens.length) break;
            for (const it of itens) {
                lidos++; daCampanha++;
                const em = String(it.email || '').trim().toLowerCase();
                const motivo = String(it.unsubreason || '').trim();
                if (!em.includes('@')) continue;
                if (NOSSO.test(motivo)) { nossos++; continue; }
                const chave = motivo || '(vazio)';
                motivos[chave] = (motivos[chave] || 0) + 1;
                if (!reais.has(em)) reais.set(em, { reason: chave.slice(0, 80), udate: it.udate_iso || it.udate || null, camp: c.name.slice(0, 40) });
            }
            pag++;
            await dorme(220);
            if (pag > 400) break;
        }
        process.stdout.write(`   id=${String(c.id).padEnd(4)} declarado=${String(c.unsubscribes).padStart(5)} lidos=${String(daCampanha).padStart(5)}  ${c.name.slice(0, 45)}\n`);
    }

    console.log(`\nlidos ${lidos} | nossos (automacao/API) ${nossos} | REAIS distintos ${reais.size}`);
    console.log('motivos reais:'); Object.entries(motivos).sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, v]) => console.log('   ' + String(v).padStart(6) + '  ' + k));

    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
    const db = await pool.connect();
    await db.query(`SET statement_timeout = '60s'`);
    const lista = [...reais.keys()];
    const emLeads = await db.query(`SELECT count(*)::int n FROM leads l WHERE lower(l.email) = ANY($1)`, [lista.slice(0, 20000)]);
    console.log(`\ndesses, na base de disparo (amostra ate 20k): ${emLeads.rows[0].n}`);
    const jaBloq = await db.query(`SELECT count(*)::int n FROM global_blocks WHERE lower(email) = ANY($1)`, [lista]);
    console.log(`ja em global_blocks: ${jaBloq.rows[0].n}`);

    if (GRAVAR) {
        const emails = [], reasons = [], datas = [];
        for (const [em, v] of reais) { emails.push(em); reasons.push('ac_unsubscribe: ' + v.reason + ' [' + v.camp + ']'); datas.push(v.udate); }
        let gravados = 0;
        for (let i = 0; i < emails.length; i += 1000) {
            const r = await db.query(`
                INSERT INTO global_blocks (email, reason, active, created_by, created_at)
                SELECT e, r, true, 'reconstrucao-ac', COALESCE(d::timestamptz, now())
                  FROM unnest($1::text[], $2::text[], $3::text[]) AS t(e, r, d)
                 WHERE NOT EXISTS (SELECT 1 FROM global_blocks g WHERE lower(g.email) = t.e)`,
                [emails.slice(i, i + 1000), reasons.slice(i, i + 1000), datas.slice(i, i + 1000)]);
            gravados += r.rowCount;
        }
        console.log(`\nGRAVADOS em global_blocks: ${gravados}`);
    } else console.log('\nRode com --gravar pra escrever.');
    db.release(); await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
