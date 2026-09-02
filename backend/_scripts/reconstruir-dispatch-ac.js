'use strict';
// Reconstroi a memoria de envio perdida na migracao pra Render (28/ago).
//
// Contexto: email_dispatch_log comecou do zero em 28/ago. Cada motor deduplica
// consultando essa tabela pela sua `category`, entao hoje o v4 (ligado) reenvia
// o e-mail #1 pra ~129k pessoas que ja receberam, e religar o insta launch
// reenviaria pra ~143k. O AC guarda quem passou por cada lista (a liberacao
// pos-envio deixa o contato com status=2 na lista), e cada lista e de um motor.
//
// O que grava: uma linha (email, category, language, email_num=1, status='sent')
// por contato da lista, com batch_id='reconstruido-ac-list<ID>' e sent_at
// travado em 27/ago (todas essas listas sao pre-migracao). ON CONFLICT DO
// NOTHING: nunca sobrescreve linha real. Reversivel com
//   DELETE FROM email_dispatch_log WHERE batch_id LIKE 'reconstruido-ac-%'
//
// Uso:  node _scripts/reconstruir-dispatch-ac.js            (simula, nao grava)
//       node _scripts/reconstruir-dispatch-ac.js --gravar   (grava)
//       node _scripts/reconstruir-dispatch-ac.js --gravar --so v4   (um motor)
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Pool } = require('pg');

const GRAVAR = process.argv.includes('--gravar');
const SO = process.argv.includes('--so') ? process.argv[process.argv.indexOf('--so') + 1] : null;
const RK = process.env.RENDER_API_KEY;
const CHECKPOINT = path.join(os.tmpdir(), 'reconstruir-dispatch-ac.json');
const TETO_SENT_AT = '2026-08-27 23:59:00-03';

// lista AC -> (motor, category, language). Listas pos-migracao (133/134/150/152)
// ficam de fora: essas ja estao no log de verdade.
const LISTAS = [
    { id: 109, motor: 'v4', category: 'blast_recovery_v4', language: 'en' },
    { id: 110, motor: 'v4', category: 'blast_recovery_v4', language: 'es' },
    { id: 95, motor: 'insta', category: 'blast_insta_v1', language: 'en' },
    { id: 111, motor: 'insta', category: 'blast_insta_v1', language: 'es' },
    { id: 93, motor: 'v3', category: 'blast_recovery_v3', language: 'en' },
    { id: 94, motor: 'v3', category: 'blast_recovery_v3', language: 'es' },
    { id: 97, motor: 'insta-rec', category: 'blast_insta_recovery_v1', language: 'en' },
    { id: 117, motor: 'insta-rec', category: 'blast_insta_recovery_v1', language: 'es' },
    { id: 116, motor: 'insta-rec', category: 'blast_insta_recovery_v1', language: 'pt' },
];

const rget = (p) => new Promise((res, rej) => {
    https.get({ host: 'api.render.com', path: p, headers: { Authorization: 'Bearer ' + RK, Accept: 'application/json' } }, r => {
        let b = ''; r.on('data', d => b += d); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(new Error(b.slice(0, 200))); } });
    }).on('error', rej);
});
const dorme = (ms) => new Promise(r => setTimeout(r, ms));
const carimbo = () => new Date().toISOString().slice(11, 19);

(async () => {
    if (!RK) throw new Error('RENDER_API_KEY ausente');
    const svcs = await rget('/v1/services?limit=50');
    const funnel = (Array.isArray(svcs) ? svcs : []).map(x => x.service || x).find(s => s && s.name === 'zapspy-funnel');
    const envs = await rget(`/v1/services/${funnel.id}/env-vars?limit=100`);
    const vars = (Array.isArray(envs) ? envs : []).map(x => x.envVar || x);
    const AC_URL = (vars.find(v => v.key === 'AC_API_URL') || {}).value;
    const AC_KEY = (vars.find(v => v.key === 'AC_API_KEY') || {}).value;
    const host = AC_URL.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const ac = (p, tent = 0) => new Promise((res) => {
        https.get({ host, path: '/api/3/' + p, headers: { 'Api-Token': AC_KEY, Accept: 'application/json' }, timeout: 30000 }, r => {
            let b = ''; r.on('data', d => b += d);
            r.on('end', async () => {
                if (r.statusCode === 429 || r.statusCode >= 500) { await dorme(2000 * (tent + 1)); return res(tent < 5 ? await ac(p, tent + 1) : {}); }
                try { res(JSON.parse(b)); } catch (e) { res({}); }
            });
        }).on('timeout', function () { this.destroy(); }).on('error', async () => { await dorme(2000); res(tent < 5 ? await ac(p, tent + 1) : {}); });
    });

    // Conexao com reconexao: a rede local cai de vez em quando e o pg derruba o
    // processo com 'Connection terminated unexpectedly'. Aqui: reconecta e
    // repete a consulta (os INSERTs sao idempotentes por ON CONFLICT).
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 1 });
    pool.on('error', () => { });
    let cli = null;
    const conecta = async () => {
        try { if (cli) cli.release(true); } catch (_) { }
        cli = await pool.connect();
        cli.on('error', () => { cli = null; });
        await cli.query(`SET statement_timeout = '60s'`);
    };
    await conecta();
    const db = {
        query: async (s, p, tent = 0) => {
            try { if (!cli) await conecta(); return await cli.query(s, p); }
            catch (e) {
                if (tent >= 5) throw e;
                console.log(`${carimbo()}    (banco caiu: ${e.message.slice(0, 60)} — reconectando em ${3 * (tent + 1)}s)`);
                cli = null; await dorme(3000 * (tent + 1));
                return db.query(s, p, tent + 1);
            }
        },
        release: () => { try { cli && cli.release(); } catch (_) { } },
    };

    let ck = {};
    try { ck = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8')); } catch (_) { }
    const salvaCk = () => fs.writeFileSync(CHECKPOINT, JSON.stringify(ck));

    console.log((GRAVAR ? '>>> MODO GRAVAR' : '>>> SIMULACAO (nada sera gravado)') + (SO ? '  | so motor ' + SO : '') + '\n');

    const totais = {};
    for (const L of LISTAS.filter(l => !SO || l.motor === SO)) {
        const chave = 'list' + L.id;
        const meta = await ac(`contacts?listid=${L.id}&status=2&limit=1`);
        const esperado = meta.meta ? +meta.meta.total : 0;
        const antes = await db.query(`SELECT count(*)::int n FROM email_dispatch_log WHERE category=$1 AND language=$2 AND email_num=1`, [L.category, L.language]);
        console.log(`${carimbo()} [${L.motor} ${L.language}] lista ${L.id}: ${esperado.toLocaleString('pt-BR')} no AC | ja no log: ${antes.rows[0].n.toLocaleString('pt-BR')}`);
        if (!GRAVAR) { totais[L.motor] = (totais[L.motor] || 0) + esperado; continue; }

        // Paginacao por id (keyset): estavel e nao degrada em offset fundo.
        let idMaior = ck[chave] || 0, lidos = 0, gravados = 0, vazias = 0;
        for (;;) {
            const r = await ac(`contacts?listid=${L.id}&status=2&limit=100&id_greater=${idMaior}&orders[id]=ASC`);
            const cs = r.contacts || [];
            if (!cs.length) { if (++vazias >= 2) break; await dorme(1500); continue; }
            vazias = 0;
            const emails = [], datas = [];
            for (const c of cs) {
                const e = String(c.email || '').trim().toLowerCase();
                if (e && e.includes('@')) { emails.push(e); datas.push(c.udate || c.cdate || TETO_SENT_AT); }
                const id = +c.id; if (id > idMaior) idMaior = id;
            }
            lidos += cs.length;
            if (emails.length) {
                const ins = await db.query(`
                    INSERT INTO email_dispatch_log (email, category, language, email_num, status, batch_id, dispatched_at, sent_at)
                    SELECT e, $1, $2, 1, 'sent', $3, LEAST(d::timestamptz, $4::timestamptz), LEAST(d::timestamptz, $4::timestamptz)
                      FROM unnest($5::text[], $6::text[]) AS t(e, d)
                    ON CONFLICT (email, category, language, email_num) DO NOTHING`,
                    [L.category, L.language, 'reconstruido-ac-list' + L.id, TETO_SENT_AT, emails, datas]);
                gravados += ins.rowCount;
            }
            ck[chave] = idMaior; salvaCk();
            if (lidos % 5000 < 100) console.log(`${carimbo()}    ... ${lidos.toLocaleString('pt-BR')} lidos, ${gravados.toLocaleString('pt-BR')} gravados (id>${idMaior})`);
            // Nao parar em pagina < 100: o AC as vezes devolve 99 no meio da
            // lista (contato apagado). So para em duas paginas vazias seguidas.
            await dorme(220); // ~4,5 req/s: abaixo do limite do AC
        }
        const depois = await db.query(`SELECT count(*)::int n FROM email_dispatch_log WHERE category=$1 AND language=$2 AND email_num=1`, [L.category, L.language]);
        console.log(`${carimbo()} [${L.motor} ${L.language}] FIM: lidos ${lidos.toLocaleString('pt-BR')} | gravados ${gravados.toLocaleString('pt-BR')} | no log agora ${depois.rows[0].n.toLocaleString('pt-BR')}\n`);
        totais[L.motor] = (totais[L.motor] || 0) + gravados;
    }

    console.log('\nRESUMO por motor: ' + JSON.stringify(totais));
    if (!GRAVAR) console.log('\nRode com --gravar pra escrever. Checkpoint em ' + CHECKPOINT);
    db.release(); await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
