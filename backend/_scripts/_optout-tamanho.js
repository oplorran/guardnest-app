'use strict';
// READ-ONLY. Amostra maior e espalhada pra estimar o tamanho do estrago:
// quantos dos 202.967 descadastrados do AC estao na nossa base de disparo e
// receberam e-mail depois de 28/ago.
const https = require('https');
const { Pool } = require('pg');
const RK = process.env.RENDER_API_KEY;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const rget = (path) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('error', rej);
});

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

    const TOTAL = 202967, PAGINAS = 12, POR = 100;
    const emails = new Set();
    for (let i = 0; i < PAGINAS; i++) {
        const off = Math.floor((TOTAL / PAGINAS) * i);
        const r = await ac(`contacts?limit=${POR}&status=2&offset=${off}`);
        ((r && r.contacts) || []).forEach(c => { const e = String(c.email || '').toLowerCase(); if (e) emails.add(e); });
        process.stdout.write('.');
    }
    const lista = [...emails];
    console.log('\n\n   amostra espalhada: ' + lista.length + ' descadastrados de ' + PAGINAS + ' pontos da base\n');

    // Uma conexao so, com teto de tempo: nada de consulta orfa pesando na producao.
    const c = await pool.connect();
    const qc = async (s, p = []) => { try { return (await c.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
    await qc(`SET statement_timeout = '60s'`);
    await qc(`CREATE TEMP TABLE amostra (em text PRIMARY KEY)`);
    await qc(`INSERT INTO amostra SELECT DISTINCT unnest($1::text[])`, [lista]);
    const emLeads = await qc(`SELECT count(DISTINCT a.em)::int n FROM amostra a JOIN leads l ON lower(l.email)=a.em`);
    const receberam = await qc(`SELECT count(DISTINCT a.em)::int pessoas, count(*)::int envios
                                  FROM amostra a JOIN email_dispatch_log d ON lower(d.email)=a.em WHERE d.status='sent'`);
    const compraram = await qc(`SELECT count(DISTINCT a.em)::int n FROM amostra a JOIN transactions t ON lower(t.email)=a.em WHERE lower(t.status)='approved'`);
    for (const r of [emLeads, receberam, compraram]) if (r[0] && r[0].ERRO) { console.log('   ERRO: ' + r[0].ERRO); c.release(); process.exit(1); }

    const pctLeads = 100 * emLeads[0].n / lista.length;
    const pctRec = 100 * receberam[0].pessoas / lista.length;

    console.log('   estao em leads (base de disparo) : ' + emLeads[0].n + '  (' + pctLeads.toFixed(1) + '%)');
    console.log('   receberam e-mail apos 28/ago     : ' + receberam[0].pessoas + ' pessoas, ' + receberam[0].envios + ' envios  (' + pctRec.toFixed(1) + '%)');
    console.log('   ja compraram alguma vez          : ' + compraram[0].n);

    console.log('\n   >>> EXTRAPOLANDO para os ' + TOTAL.toLocaleString('pt-BR') + ' descadastrados:');
    console.log('       ~' + Math.round(TOTAL * pctLeads / 100).toLocaleString('pt-BR') + ' estao na base de disparo');
    console.log('       ~' + Math.round(TOTAL * pctRec / 100).toLocaleString('pt-BR') + ' ja receberam e-mail nosso desde 28/ago');

    const base = await qc(`SELECT count(DISTINCT lower(email))::int n FROM leads WHERE email IS NOT NULL AND email<>''`);
    console.log('\n   base total de disparo (leads distintos): ' + base[0].n.toLocaleString('pt-BR'));
    console.log('   fatia da base que na verdade descadastrou: ~' +
        (100 * (TOTAL * pctLeads / 100) / base[0].n).toFixed(1) + '%');

    c.release();
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
