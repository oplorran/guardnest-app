'use strict';

/**
 * Domínio próprio de afiliado, liberado para qualquer conta identificada.
 *
 * O afiliado aponta o domínio raiz (registro A) para o proxy. O proxy pergunta
 * a /api/afiliado-dominio-permitido antes de emitir certificado, e os links do
 * painel só passam a usar esse host quando o DNS já aponta para o IP certo.
 * Enquanto aponta para outro lugar, o status fica pendente e os links continuam
 * no endereço padrão. Cada conta pode ter vários domínios; o host é único.
 *
 * Quem chama a API ainda precisa do par código+e-mail da própria conta. A
 * função em si não fica mais restrita a um e-mail piloto.
 */

const dns = require('dns').promises;
const pool = require('../database');
const { estaQueimado } = require('../lib/link-base');

const PROXY_IP = process.env.AFILIADO_PROXY_IP || '137.184.104.63';
const LIMITE = 10;

// Domínios do sistema (cloaking, webhooks, etc.) que o proxy pode servir
// mesmo sendo subdomínios (ehRaiz retorna false pra eles). Vem de CLOAKING_DOMAINS.
const SYSTEM_DOMAINS = new Set(
    String(process.env.CLOAKING_DOMAINS || '')
        .split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
);

// Sufixos de dois níveis em que o domínio raiz tem três rótulos (exemplo.com.br).
const SUFIXOS = new Set([
    'com.br', 'net.br', 'org.br', 'co.uk', 'com.au', 'co.nz', 'com.mx', 'com.ar', 'com.co',
]);

const RESERVADOS = new Set([
    'tryfidelo.pro', 'www.tryfidelo.pro', 'tryfidelo.com', 'www.tryfidelo.com', 'localhost', 'onrender.com',
]);

let _tabelaPronta = false;
let _criando = null;
let ativos = new Set();
// host -> { id, token }. token vazio: o navegador usa o id e o CAPI fica no pixel padrão.
let pixels = new Map();

function liberado(email) {
    return !!String(email || '').trim();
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
    if (host.endsWith('.onrender.com') || host.endsWith('.tryfidelo.pro') || host.endsWith('.tryfidelo.com')) return true;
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
        email         TEXT NOT NULL,
        host          TEXT PRIMARY KEY,
        status        TEXT NOT NULL,
        atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await migraChave();
    await pool.query(
        `CREATE INDEX IF NOT EXISTS afiliado_dominio_email_idx ON afiliado_dominio (email)`
    );
    await pool.query(`ALTER TABLE afiliado_dominio ADD COLUMN IF NOT EXISTS pixel_id TEXT`);
    await pool.query(`ALTER TABLE afiliado_dominio ADD COLUMN IF NOT EXISTS pixel_token TEXT`);
    _tabelaPronta = true;
    await sincroniza();
}

// A tabela nasceu com o e-mail como chave, um domínio por conta. A chave passa
// a ser o host para a mesma conta poder guardar vários. O LOCK evita duas
// instâncias migrando ao mesmo tempo.
async function migraChave() {
    await pool.query(`
        DO $$
        DECLARE pk text;
        BEGIN
            LOCK TABLE afiliado_dominio IN ACCESS EXCLUSIVE MODE;
            SELECT string_agg(a.attname, ',' ORDER BY a.attnum) INTO pk
              FROM pg_index i
              JOIN pg_attribute a
                ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
             WHERE i.indrelid = 'afiliado_dominio'::regclass
               AND i.indisprimary;
            IF pk IS DISTINCT FROM 'host' THEN
                ALTER TABLE afiliado_dominio DROP CONSTRAINT IF EXISTS afiliado_dominio_pkey;
                ALTER TABLE afiliado_dominio DROP CONSTRAINT IF EXISTS afiliado_dominio_host_key;
                ALTER TABLE afiliado_dominio ADD PRIMARY KEY (host);
            END IF;
        END $$;
    `);
}

async function sincroniza() {
    const { rows } = await pool.query(
        `SELECT host, status, pixel_id, pixel_token FROM afiliado_dominio`
    );
    ativos = new Set(rows.filter((r) => r.status === 'ativo').map((r) => r.host));
    const proximos = new Map();
    for (const r of rows) {
        const id = String(r.pixel_id || '').trim();
        if (id) proximos.set(r.host, { id, token: String(r.pixel_token || '').trim() });
    }
    pixels = proximos;
}

function permiteHost(host) {
    return ativos.has(normHost(host));
}

// Pixel do domínio, ou null quando o afiliado não cadastrou. O funil então
// segue o pixel que a página já usa.
function pixelPara(host) {
    let h = normHost(host).split(':')[0];
    if (!h) return null;
    return pixels.get(h) || pixels.get(h.replace(/^www\./, '')) || null;
}

// CAPI e Purchase só trocam de pixel quando há token. Sem token, o evento
// do servidor permanece no pixel padrão e o navegador é que usa o id.
function aplicarNoCapi(opcoes, host) {
    const px = pixelPara(host);
    if (!px || !px.id || !px.token || !opcoes) return '';
    opcoes.pixelIds = [px.id];
    opcoes.accessToken = px.token;
    opcoes.pixelName = 'pixel do domínio';
    return px.id;
}

function pixelIdValido(bruto) {
    const id = String(bruto || '').trim();
    if (!id) return '';
    return /^\d{10,20}$/.test(id) ? id : null;
}

function tokenLimpo(bruto) {
    const t = String(bruto == null ? '' : bruto).trim();
    if (!t) return '';
    if (t.length > 512 || /[\s<>"']/.test(t)) return null;
    return t;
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

function emailDe(email) {
    return String(email || '').trim().toLowerCase();
}

async function listar(email) {
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT host, status, atualizado_em, pixel_id, pixel_token
           FROM afiliado_dominio
          WHERE email = $1
          ORDER BY atualizado_em DESC`,
        [emailDe(email)]
    );
    return rows;
}

function basesDeRows(rows) {
    return rows
        .filter((r) => r.status === 'ativo')
        .slice()
        .sort((a, b) => new Date(a.atualizado_em) - new Date(b.atualizado_em))
        .map((r) => `https://${r.host}`);
}

function vista(rows, extra) {
    const lista = rows || [];
    const bases = basesDeRows(lista);
    const foco = extra && extra.host
        ? lista.find((r) => r.host === extra.host)
        : null;
    const primeiro = lista.find((r) => r.status === 'ativo') || lista[0] || null;
    const mostrado = foco || primeiro;
    const out = {
        ok: true,
        liberado: true,
        ip: PROXY_IP,
        dominios: lista.map((r) => ({
            host: r.host,
            status: r.status,
            base: r.status === 'ativo' ? `https://${r.host}` : null,
            atualizado_em: r.atualizado_em,
            pixel_id: r.pixel_id || '',
            pixel_token_salvo: !!r.pixel_token,
        })),
        bases,
        host: mostrado ? mostrado.host : null,
        status: mostrado ? mostrado.status : null,
        base: bases[0] || null,
    };
    if (extra && extra.checagem) out.checagem = extra.checagem;
    if (extra && extra.host) out.host = extra.host;
    if (extra && extra.status) out.status = extra.status;
    return out;
}

async function consultar(email) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    return vista(await listar(email));
}

async function salvar(email, hostBruto) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    const emailN = emailDe(email);
    const host = normHost(hostBruto);
    if (!ehRaiz(host)) return { ok: false, motivo: 'formato' };
    if (reservado(host)) return { ok: false, motivo: 'reservado' };
    await garanteTabela();
    const dono = await pool.query(
        `SELECT email FROM afiliado_dominio WHERE host = $1`,
        [host]
    );
    const jaExiste = dono.rows[0];
    if (jaExiste && jaExiste.email !== emailN) return { ok: false, motivo: 'em_uso' };
    if (!jaExiste) {
        const n = await pool.query(
            `SELECT COUNT(*)::int AS n FROM afiliado_dominio WHERE email = $1`,
            [emailN]
        );
        if (n.rows[0].n >= LIMITE) return { ok: false, motivo: 'limite' };
    }
    const checagem = await checar(host);
    const status = checagem.resultado === 'ok' ? 'ativo' : 'pendente';
    try {
        await pool.query(
            `INSERT INTO afiliado_dominio (email, host, status, atualizado_em)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (host) DO UPDATE
                SET status = EXCLUDED.status,
                    atualizado_em = NOW()
              WHERE afiliado_dominio.email = EXCLUDED.email`,
            [emailN, host, status]
        );
    } catch (e) {
        if (e.code === '23505') return { ok: false, motivo: 'em_uso' };
        throw e;
    }
    await sincroniza();
    return vista(await listar(emailN), { host, status, checagem });
}

async function gravarPixel(email, hostBruto, pixelIdBruto, tokenBruto, tokenVeio) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    const emailN = emailDe(email);
    const host = normHost(hostBruto);
    if (!host) return { ok: false, motivo: 'vazio' };
    const pid = pixelIdValido(pixelIdBruto);
    if (pid === null) return { ok: false, motivo: 'pixel' };
    let token = null;
    if (pid && tokenVeio) {
        token = tokenLimpo(tokenBruto);
        if (token === null) return { ok: false, motivo: 'pixel_token' };
    }
    await garanteTabela();
    const dono = await pool.query(
        `SELECT email, pixel_id, pixel_token FROM afiliado_dominio WHERE host = $1`,
        [host]
    );
    const atual = dono.rows[0];
    if (!atual || atual.email !== emailN) return { ok: false, motivo: 'vazio' };
    if (!pid) token = null;
    else if (!tokenVeio) token = String(atual.pixel_id || '') === pid ? (atual.pixel_token || null) : null;
    else token = token || null;
    await pool.query(
        `UPDATE afiliado_dominio
            SET pixel_id = $3, pixel_token = $4
          WHERE host = $1 AND email = $2`,
        [host, emailN, pid || null, token]
    );
    await sincroniza();
    return vista(await listar(emailN), { host });
}

async function verificar(email, hostBruto) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    const rows = await listar(email);
    const host = normHost(hostBruto) || (rows.length === 1 ? rows[0].host : '');
    if (!host || !rows.some((r) => r.host === host)) return { ok: false, motivo: 'vazio' };
    return salvar(email, host);
}

async function remover(email, hostBruto) {
    if (!liberado(email)) return { ok: false, motivo: 'nao_liberado' };
    const emailN = emailDe(email);
    const host = normHost(hostBruto);
    if (!host) return { ok: false, motivo: 'vazio' };
    await garanteTabela();
    const apagou = await pool.query(
        `DELETE FROM afiliado_dominio WHERE email = $1 AND host = $2`,
        [emailN, host]
    );
    if (!apagou.rowCount) return { ok: false, motivo: 'vazio' };
    await sincroniza();
    return vista(await listar(emailN));
}

async function basesDe(email) {
    if (!liberado(email)) return [];
    return basesDeRows(await listar(email));
}

async function baseDe(email) {
    const bases = await basesDe(email);
    return bases[0] || null;
}

async function certificadoPermitido(domain) {
    const host = normHost(domain);
    // Domínios do sistema (go.zappdetect.com, etc.) — sempre permitidos.
    // São subdomínios que ehRaiz rejeita mas o proxy precisa servir.
    if (SYSTEM_DOMAINS.has(host)) return true;
    if (!ehRaiz(host)) return false;
    await garanteTabela();
    const { rows } = await pool.query(
        `SELECT 1 FROM afiliado_dominio WHERE host = $1 AND status = 'ativo'`,
        [host]
    );
    if (rows.length) await sincroniza();
    return rows.length > 0;
}

let _sincronizando = null;
async function aquecer() {
    if (_sincronizando) return _sincronizando;
    _sincronizando = garanteTabela()
        .then(sincroniza)
        .catch(() => {})
        .finally(() => { _sincronizando = null; });
    return _sincronizando;
}

// Outra instância pode ter ativado o domínio. O domainGuard lê este conjunto
// de forma síncrona, então ele se atualiza sozinho a cada meio minuto.
garanteTabela().catch(() => {});
setInterval(() => {
    garanteTabela().then(sincroniza).catch(() => {});
}, 30000).unref();

module.exports = {
    PROXY_IP,
    liberado,
    permiteHost,
    consultar,
    salvar,
    gravarPixel,
    pixelPara,
    aplicarNoCapi,
    aquecer,
    verificar,
    remover,
    baseDe,
    basesDe,
    certificadoPermitido,
};
