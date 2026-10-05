'use strict';

/**
 * Domínio próprio de afiliado, piloto de uma conta só.
 *
 * O afiliado aponta o domínio raiz (registro A) para o proxy. O proxy pergunta
 * a /api/afiliado-dominio-permitido antes de emitir certificado, e os links do
 * painel só passam a usar esse host quando o DNS já aponta para o IP certo.
 * Enquanto aponta para outro lugar, o status fica pendente e os links continuam
 * em tryfidelo.com.
 *
 * A trava do e-mail é de propósito: o restante dos afiliados não vê a função
 * nem consegue gravar um host chamando a API direto.
 */

const dns = require('dns').promises;
const pool = require('../database');
const { estaQueimado } = require('../lib/link-base');

const EMAIL_PILOTO = 'pedroitalodev@gmail.com';
const PROXY_IP = process.env.AFILIADO_PROXY_IP || '137.184.104.63';

// Sufixos de dois níveis em que o domínio raiz tem três rótulos (exemplo.com.br).
const SUFIXOS = new Set([
    'com.br', 'net.br', 'org.br', 'co.uk', 'com.au', 'co.nz', 'com.mx', 'com.ar', 'com.co',
]);

const RESERVADOS = new Set([
    'tryfidelo.com', 'www.tryfidelo.com', 'localhost', 'onrender.com',
]);

let _tabelaPronta = false;
let _criando = null;
let ativos = new Set();

function liberado(email) {
    return String(email || '').trim().toLowerCase() === EMAIL_PILOTO;
}

function normHost(bruto) {
    return String(bruto || '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/\.$/, '');
}

function ehRaiz(host) {
    if (!host || host.length > 253 || host.includes('..')) return false;
    if (!/^[a-z0-9.-]+$/.test(host)) return false;
    if (host.startsWith('www.')) return false;
    const partes = host.split('.');
    if (partes.some((p) => !p || p.length > 63 || !/^[a-z0-9-]+$/.test(p) || p.startsWith('-') || p.endsWith('-'))) {
        return false;
    }
    const dois = partes.slice(-2).join('.');
    if (SUFIXOS.has(dois)) return partes.length === 3;
    return partes.length === 2;
}

function reservado(host) {
    if (RESERVADOS.has(host)) return true;
    if (host.endsWith('.onrender.com') || host.endsWith('.tryfidelo.com')) return true;
    return estaQueimado('https://' + host);
}

function garanteTabela() {
    if (_tabelaPronta) return Promise.resolve();
    if (!_criando) _criando = criaTabela().finally(() => { _criando = null; });
    return _criando;
}

async function criaTabela() {
    if (_tabelaPronta) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS afiliado_dominio (
        email         TEXT PRIMARY KEY,
        host          TEXT NOT NULL UNIQUE,
        status        TEXT NOT NULL,
        atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    _tabelaPronta = true;
    await sincroniza();
}

async function sincroniza() {
    const { rows } = await pool.query(
        `SELECT host FROM afiliado_dominio WHERE status = 'ativo'`
    );
    ativos = new Set(rows.map((r) => r.host));
}

function permiteHost(host) {
    return ativos.has(normHost(host));
}

async function checar(host) {
    try {
        const ips = [...new Set(await dns.resolve4(host))];
        if (ips.includes(PROXY_IP)) return { resultado: 'ok', ips };
        return { resultado: 'ip_errado', ips };
    } catch (e) {
        const codigo = String((e && e.code) || '');
        if (codigo === 'ENOTFOUND') return { resultado: 'nao_propagou', ips: [] };
        if (codigo === 'ENODATA') return { resultado: 'sem_a', ips: [] };
        if (codigo === 'ETIMEOUT' || codigo === 'ETIME' || codigo === 'ETIMEDOUT' || codigo === 'EAI_AGAIN') {
            return { resultado: 'timeout', ips: [] };
        }
        return { resultado: 'erro_dns', ips: [], codigo: codigo.slice(0, 40) || 'desconhecido' };
    }
}

async function ler(email) {
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT host, status FROM afiliado_dominio WHERE email = $1`,
        [String(email || '').trim().toLowerCase()]
    );
    return rows[0] || null;
}

function vista(row, checagem) {
    const ativo = row && row.status === 'ativo';
    const out = {
        ok: true,
        liberado: true,
        host: row ? row.host : null,
        status: row ? row.status : null,
        ip: PROXY_IP,
        base: ativo ? `https://${row.host}` : null,
    };
    if (checagem) out.checagem = checagem;
    return out;
}

async function consultar(email) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    return vista(await ler(email));
}

async function salvar(email, hostBruto) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    const emailN = String(email).trim().toLowerCase();
    const host = normHost(hostBruto);
    if (!ehRaiz(host)) return { ok: false, motivo: 'formato' };
    if (reservado(host)) return { ok: false, motivo: 'reservado' };
    await garanteTabela();
    const checagem = await checar(host);
    const status = checagem.resultado === 'ok' ? 'ativo' : 'pendente';
    await pool.query(
        `INSERT INTO afiliado_dominio (email, host, status, atualizado_em)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (email) DO UPDATE
            SET host = EXCLUDED.host,
                status = EXCLUDED.status,
                atualizado_em = NOW()`,
        [emailN, host, status]
    );
    await sincroniza();
    return vista({ host, status }, checagem);
}

async function verificar(email) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    const row = await ler(email);
    if (!row) return { ok: false, motivo: 'vazio' };
    return salvar(email, row.host);
}

async function remover(email) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    await garanteTabela();
    await pool.query(`DELETE FROM afiliado_dominio WHERE email = $1`, [
        String(email).trim().toLowerCase(),
    ]);
    await sincroniza();
    return vista(null);
}

async function baseDe(email) {
    if (!liberado(email)) return null;
    const row = await ler(email);
    if (!row || row.status !== 'ativo') return null;
    return `https://${row.host}`;
}

async function certificadoPermitido(domain) {
    const host = normHost(domain);
    if (!ehRaiz(host)) return false;
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT 1 FROM afiliado_dominio WHERE host = $1 AND status = 'ativo' AND email = $2`,
        [host, EMAIL_PILOTO]
    );
    if (rows.length) await sincroniza();
    return rows.length > 0;
}

// Outra instância pode ter ativado o domínio. O domainGuard lê este conjunto
// de forma síncrona, então ele se atualiza sozinho a cada meio minuto.
setInterval(() => {
    garanteTabela().then(sincroniza).catch(() => {});
}, 30000).unref();

module.exports = {
    EMAIL_PILOTO,
    PROXY_IP,
    liberado,
    permiteHost,
    consultar,
    salvar,
    verificar,
    remover,
    baseDe,
    certificadoPermitido,
};
