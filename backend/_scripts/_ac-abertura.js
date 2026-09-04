'use strict';
/**
 * READ-ONLY. Por que blast grande abre 4% e blast pequeno abre 25%?
 *
 * Lê as campanhas do AC com os campos CERTOS. O `_ac-campanhas.js` usava
 * `send_amount`, que não existe na API v3 (o certo é `send_amt`) e por isso
 * mostrava enviados=0 em tudo.
 *
 * Usa `verified_unique_opens` além de `uniqueopens`: o segundo conta prefetch
 * de robô (Apple Mail Privacy Protection abre tudo), e sem separar os dois um
 * blast pequeno para base engajada parece melhor do que é.
 *
 * Uso: RENDER_API_KEY=... node _scripts/_ac-abertura.js
 */
const https = require('https');

const RK = process.env.RENDER_API_KEY;
const rget = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('error', rej);
});

const pct = (a, b) => (b > 0 ? (a / b * 100) : 0);
const f1 = (x) => x.toFixed(1);
const n = (x, w) => String(x).padStart(w);

(async () => {
    const svcs = await rget('/v1/services?limit=50');
    const funnel = (Array.isArray(svcs) ? svcs : []).map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await rget(`/v1/services/${funnel.id}/env-vars?limit=100`);
    const vars = (Array.isArray(envs) ? envs : []).map(x => x.envVar || x);
    const AC_URL = (vars.find(v => v.key === 'AC_API_URL') || {}).value;
    const AC_KEY = (vars.find(v => v.key === 'AC_API_KEY') || {}).value;
    const host = AC_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const ac = (path) => new Promise((res) => {
        https.get({ host, path: '/api/3/' + path, headers: { 'Api-Token': AC_KEY, Accept: 'application/json' } }, r => {
            let b = ''; r.on('data', d => b += d);
            r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { res({}); } });
        }).on('error', () => res({}));
    });

    const todas = [];
    for (let off = 0; off < 2000; off += 100) {
        const r = await ac(`campaigns?limit=100&offset=${off}&orders[sdate]=DESC`);
        const c = r.campaigns || [];
        todas.push(...c);
        if (c.length < 100) break;
    }

    // Só campanha que realmente saiu. status 5 = sent; send_amt>0 é a prova.
    const camp = todas
        .filter(c => +c.send_amt > 0)
        .map(c => ({
            id: c.id,
            nome: String(c.name || ''),
            data: String(c.sdate || c.ldate || '').slice(0, 10),
            env: +c.send_amt || 0,
            ab: +c.uniqueopens || 0,
            abv: +c.verified_unique_opens || 0,
            cl: +c.uniquelinkclicks || 0,
            un: +c.unsubscribes || 0,
            hb: +c.hardbounces || 0,
            sb: +c.softbounces || 0,
        }));

    const tot = camp.reduce((a, c) => ({
        env: a.env + c.env, ab: a.ab + c.ab, abv: a.abv + c.abv,
        cl: a.cl + c.cl, un: a.un + c.un, hb: a.hb + c.hb, sb: a.sb + c.sb,
    }), { env: 0, ab: 0, abv: 0, cl: 0, un: 0, hb: 0, sb: 0 });

    console.log(`${camp.length} campanhas com envio real (de ${todas.length} no AC)`);
    console.log(`total enviado: ${tot.env.toLocaleString('pt-BR')}   abertura ${f1(pct(tot.ab, tot.env))}%`
        + ` (verificada ${f1(pct(tot.abv, tot.env))}%)   clique ${f1(pct(tot.cl, tot.env))}%`
        + `   bounce ${f1(pct(tot.hb + tot.sb, tot.env))}%\n`);

    // ── 1) abertura por TAMANHO do disparo ──────────────────────────────────
    console.log('=== 1) ABERTURA POR TAMANHO DO DISPARO ===');
    console.log('   se abertura cai conforme o disparo cresce, o problema é alcance/base,');
    console.log('   não conteúdo: o mesmo email rende menos quando vai pra mais gente.\n');
    const faixas = [
        { t: '1 a 50', min: 1, max: 50 },
        { t: '51 a 500', min: 51, max: 500 },
        { t: '501 a 2 mil', min: 501, max: 2000 },
        { t: '2 mil a 10 mil', min: 2001, max: 10000 },
        { t: 'acima de 10 mil', min: 10001, max: Infinity },
    ];
    console.log('   faixa              camp    enviados   abertura  verific.  clique   unsub   bounce');
    for (const f of faixas) {
        const g = camp.filter(c => c.env >= f.min && c.env <= f.max);
        if (!g.length) continue;
        const s = g.reduce((a, c) => ({
            env: a.env + c.env, ab: a.ab + c.ab, abv: a.abv + c.abv,
            cl: a.cl + c.cl, un: a.un + c.un, hb: a.hb + c.hb, sb: a.sb + c.sb,
        }), { env: 0, ab: 0, abv: 0, cl: 0, un: 0, hb: 0, sb: 0 });
        console.log(`   ${f.t.padEnd(18)}${n(g.length, 4)}${n(s.env.toLocaleString('pt-BR'), 12)}`
            + `${n(f1(pct(s.ab, s.env)) + '%', 10)}${n(f1(pct(s.abv, s.env)) + '%', 10)}`
            + `${n(f1(pct(s.cl, s.env)) + '%', 8)}${n(f1(pct(s.un, s.env)) + '%', 8)}`
            + `${n(f1(pct(s.hb + s.sb, s.env)) + '%', 9)}`);
    }

    // ── 2) as maiores campanhas, uma por uma ────────────────────────────────
    console.log('\n=== 2) AS 18 MAIORES CAMPANHAS ===');
    console.log('   data        enviados  abert  verif  cliq  unsub  bounce  nome');
    for (const c of [...camp].sort((a, b) => b.env - a.env).slice(0, 18)) {
        console.log(`   ${c.data}${n(c.env.toLocaleString('pt-BR'), 10)}`
            + `${n(f1(pct(c.ab, c.env)) + '%', 7)}${n(f1(pct(c.abv, c.env)) + '%', 7)}`
            + `${n(f1(pct(c.cl, c.env)) + '%', 6)}${n(f1(pct(c.un, c.env)) + '%', 7)}`
            + `${n(f1(pct(c.hb + c.sb, c.env)) + '%', 8)}  ${c.nome.slice(0, 34)}`);
    }

    // ── 3) linha do tempo: reputação está piorando? ─────────────────────────
    console.log('\n=== 3) LINHA DO TEMPO POR MÊS ===');
    console.log('   abertura caindo mês a mês com bounce subindo = reputação/entregabilidade.');
    console.log('   abertura estável = o problema é de quem recebe, não de domínio queimado.\n');
    const meses = new Map();
    for (const c of camp) {
        const m = c.data.slice(0, 7);
        if (!m || m.length !== 7) continue;
        if (!meses.has(m)) meses.set(m, { env: 0, ab: 0, abv: 0, cl: 0, un: 0, hb: 0, sb: 0, camp: 0 });
        const a = meses.get(m);
        a.camp++; a.env += c.env; a.ab += c.ab; a.abv += c.abv;
        a.cl += c.cl; a.un += c.un; a.hb += c.hb; a.sb += c.sb;
    }
    console.log('   mês       camp    enviados   abertura  verific.  clique   unsub   bounce');
    for (const [m, a] of [...meses.entries()].sort()) {
        console.log(`   ${m}${n(a.camp, 7)}${n(a.env.toLocaleString('pt-BR'), 12)}`
            + `${n(f1(pct(a.ab, a.env)) + '%', 10)}${n(f1(pct(a.abv, a.env)) + '%', 10)}`
            + `${n(f1(pct(a.cl, a.env)) + '%', 8)}${n(f1(pct(a.un, a.env)) + '%', 8)}`
            + `${n(f1(pct(a.hb + a.sb, a.env)) + '%', 9)}`);
    }

    // ── 4) quanto do disparo total é blast grande ───────────────────────────
    console.log('\n=== 4) ONDE ESTÁ O VOLUME ===');
    const grandes = camp.filter(c => c.env > 2000);
    const gEnv = grandes.reduce((a, c) => a + c.env, 0);
    const gAb = grandes.reduce((a, c) => a + c.ab, 0);
    console.log(`   ${grandes.length} campanhas acima de 2 mil concentram ${f1(pct(gEnv, tot.env))}% do envio total`);
    console.log(`   e produzem ${f1(pct(gAb, tot.ab))}% das aberturas.`);
    console.log(`   ou seja: a maior parte do esforço rende ${f1(pct(gAb, gEnv))}% de abertura,`);
    console.log(`   contra ${f1(pct(tot.ab - gAb, tot.env - gEnv))}% do resto.`);
})().catch(e => { console.error('ERRO: ' + e.message); process.exit(1); });
