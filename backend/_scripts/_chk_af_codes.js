const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');

const CODES = [
    // amostra: todos os fronts detectados manualmente? vamos carregar do sheet
];

const URL = 'https://docs.google.com/spreadsheets/d/1nokPz3ZCVulPEbRXTIoQWg_cbgFdsbfl/export?format=csv&gid=110932593';
const FRONTS = new Set(['GramScope', 'LoveScope', 'Hub AI', 'Vireontrick 2.0']);

function parseCsv(text) {
    const out = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
            if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
            else cur += c;
        } else if (c === '"') q = true;
        else if (c === ',') { row.push(cur); cur = ''; }
        else if (c === '\n') { row.push(cur); cur = ''; out.push(row); row = []; }
        else if (c !== '\r') cur += c;
    }
    if (cur.length || row.length) { row.push(cur); out.push(row); }
    return out;
}

(async () => {
    const r = await fetch(URL, { signal: AbortSignal.timeout(30000) });
    const rows = parseCsv(await r.text()).slice(1);
    const fronts = [];
    for (const x of rows) {
        const [, codigo, nome, email, tipo, comissao, produto] = x;
        if (x[0] !== 'Ativo') continue;
        if (FRONTS.has(produto.trim())) {
            fronts.push({ codigo: codigo.trim().toUpperCase(), nome: nome.trim(), email: email.trim().toLowerCase(), produto: produto.trim() });
        }
    }
    const codes = fronts.map((f) => f.codigo);
    console.log('fronts na planilha:', fronts.length);
    const { rows: ex } = await pool.query(
        `SELECT codigo, grupo, nome, email, funil, idioma, front, plataforma, origem, visto_em
           FROM afiliado_codigos WHERE codigo = ANY($1::text[])
          ORDER BY codigo`, [codes]);
    console.log('já no banco (por código):', ex.length);
    for (const row of ex) console.log(JSON.stringify(row));

    const { rows: allFronts } = await pool.query(
        `SELECT codigo, grupo, nome, funil, idioma, plataforma, origem
           FROM afiliado_codigos
          WHERE LOWER(email) = ANY($1::text[]) AND front
          ORDER BY LOWER(email), plataforma, codigo`,
        [[...new Set(fronts.map((f) => f.email))]]);
    console.log('\nfronts atuais no banco desses emails:', allFronts.length);
    for (const row of allFronts) console.log(JSON.stringify(row));

    await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
