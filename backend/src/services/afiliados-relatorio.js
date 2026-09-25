'use strict';

/**
 * Relatório semanal por e-mail pra cada afiliado: a semana dele, a posição, a
 * meta do mês, as campanhas com estorno alto e o link do painel.
 *
 * Existe porque o convite ao painel dependia de você copiar e mandar um por um
 * no WhatsApp. O e-mail sai sozinho toda segunda às 9h (Brasília), mas só
 * depois de ativado na admin — lá dá pra ver a prévia e mandar um teste pra
 * você antes. Quem pedir pra não receber entra na lista de fora.
 */
const pool = require('../database');
const mapa = require('./afiliados-mapa');
const { placarDoGrupo } = require('./afiliados-desempenho');
const { usdBrl } = require('./cotacao');
const { baseLinks } = require('../lib/link-base');
const { sendTransactionalEmail } = require('./transactional-mailer');

const CHAVE = 'relatorio_semanal';
const TZ = 'America/Sao_Paulo';

async function configuracao() {
    return (await mapa.config(CHAVE)) || { ativo: false, fora: [], ultimo: null };
}
async function gravaConfiguracao(c) {
    const atual = await configuracao();
    const nova = { ...atual, ...c };
    nova.fora = [...new Set((nova.fora || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
    await mapa.gravaConfig(CHAVE, nova);
    return nova;
}

/** Quem recebe: todo afiliado com e-mail e código de front, fora os removidos. */
async function destinatarios() {
    await mapa.garanteTabela();
    const { rows } = await pool.query(`
        SELECT grupo, MAX(nome) AS nome, MIN(LOWER(email)) AS email,
               MIN(codigo) FILTER (WHERE front) AS codigo_front
          FROM afiliado_codigos GROUP BY grupo
        HAVING MIN(email) IS NOT NULL AND MIN(codigo) FILTER (WHERE front) IS NOT NULL`);
    return rows.filter((r) => !mapa.afiliacaoRemovida(r.email));
}

function esc(s) {
    return String(s == null ? '' : s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
}
function primeiroNome(n) {
    const p = String(n || '').trim().split(/\s+/)[0] || '';
    // "SR. MAGNATA", "KA MARKETING": nome de empresa não vira "Olá, Ka".
    return /^[A-ZÀ-Ú]{2,}\.?$/.test(p) || p.length < 2 ? '' : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

/** Monta assunto e HTML de um afiliado. Não envia nada. */
async function monta(dest) {
    const [p, cot] = await Promise.all([placarDoGrupo(dest.grupo, dest.nome), usdBrl()]);
    if (!p || !p.ok) return null;
    const brl = cot ? cot.brl : null;
    const din = (v) => (brl
        ? 'R$ ' + (Number(v || 0) * brl).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : 'US$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    const base = String(baseLinks() || '').replace(/\/+$/, '');
    const link = `${base}/afiliados/?k=${encodeURIComponent(process.env.AFILIADOS_KEY || '')}`
        + `&code=${encodeURIComponent(dest.codigo_front)}&email=${encodeURIComponent(dest.email)}`;
    const nome = primeiroNome(dest.nome);

    const linhas = [];
    if (p.v7 > 0) {
        linhas.push(`<p style="font-size:15px;margin:0 0 6px">Nos últimos 7 dias você fez <b>${din(p.c7)}</b> de comissão em <b>${p.v7}</b> ${p.v7 === 1 ? 'venda' : 'vendas'}.</p>`);
        if (p.posicao) {
            linhas.push(`<p style="margin:0 0 6px;color:#555">Você está em <b>${p.posicao}º</b> entre os ${p.deQuantos} afiliados que venderam nos últimos 30 dias`
                + (p.faltaSubir != null && p.posicao > 1 ? ` — faltam ${din(p.faltaSubir)} pra passar o ${p.posicao - 1}º.` : '.') + '</p>');
        }
    } else if (p.v30 > 0) {
        linhas.push(`<p style="font-size:15px;margin:0 0 6px">Sua semana ficou sem venda. Nos últimos 30 dias foram <b>${din(p.c30)}</b> de comissão — seus links continuam funcionando.</p>`);
    } else {
        linhas.push('<p style="font-size:15px;margin:0 0 6px">Você ainda não fez a primeira venda. No painel tem a oferta pra começar, os parâmetros prontos pro Meta e o teste do link.</p>');
    }
    if (p.meta && p.meta.faixas && p.meta.faixas.length && brl) {
        const c = p.meta.c * brl;
        const prox = p.meta.faixas.find((f) => c < f.valor);
        linhas.push(`<p style="margin:10px 0 6px">Meta do mês: <b>R$ ${Math.round(c).toLocaleString('pt-BR')}</b>`
            + (prox ? ` — faltam <b>R$ ${Math.round(prox.valor - c).toLocaleString('pt-BR')}</b> pra R$ ${prox.valor.toLocaleString('pt-BR')}${prox.premio ? ' (' + esc(prox.premio) + ')' : ''}.`
                : ' — você bateu todas as faixas.') + '</p>');
    }
    const piores = (p.campanhasPiores || []).filter((x) => x.estornoPct >= 30 && x.vendas + x.estornos >= 10).slice(0, 3);
    if (piores.length) {
        linhas.push('<p style="margin:10px 0 4px"><b>Campanhas com estorno alto</b> (vale revisar o criativo ou pausar):</p><ul style="margin:0 0 6px;padding-left:18px;color:#555">'
            + piores.map((x) => `<li>${esc(x.nome)}: ${x.estornos} de ${x.vendas + x.estornos} (${String(x.estornoPct).replace('.', ',')}%)</li>`).join('') + '</ul>');
    }

    const assunto = p.v7 > 0
        ? `Sua semana: ${din(p.c7)} em comissão${p.posicao ? ` · ${p.posicao}º lugar` : ''}`
        : 'Seu painel de afiliado ZappDetect';
    const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;color:#1b2027;line-height:1.5">
  <p style="font-size:16px;margin:0 0 12px">${nome ? 'Oi, ' + esc(nome) + '!' : 'Oi!'}</p>
  ${linhas.join('\n  ')}
  <p style="margin:18px 0"><a href="${esc(link)}" style="background:#2563eb;color:#fff;text-decoration:none;padding:11px 18px;border-radius:9px;font-weight:600;display:inline-block">Abrir meu painel</a></p>
  <p style="margin:0;color:#777;font-size:12.5px">No painel: vendas e comissão do dia, quanto já passou da janela de estorno, campanhas e os parâmetros prontos pro Meta. O link já entra direto; guarde ele.</p>
  <p style="margin:14px 0 0;color:#999;font-size:11.5px">${brl ? `Valores em reais pela cotação de US$ 1 = R$ ${brl.toFixed(2).replace('.', ',')}; a PerfectPay paga em dólar. ` : ''}Não quer receber este resumo? Responda este e-mail.</p>
</div>`;
    return { assunto, html };
}

/** Prévia: o HTML de um afiliado, sem enviar. */
async function previa(grupo) {
    const l = await destinatarios();
    const d = (grupo && l.find((x) => x.grupo === grupo)) || l[0];
    if (!d) return null;
    const m = await monta(d);
    return m ? { ...m, para: d.email, nome: d.nome } : null;
}

/** Envia o relatório de um afiliado pra outro endereço (teste). */
async function teste(para, grupo) {
    const p = await previa(grupo);
    if (!p) return { ok: false, motivo: 'sem_afiliado' };
    const r = await sendTransactionalEmail({ to: para, subject: '[teste] ' + p.assunto, html: p.html });
    return { ok: !!(r && r.sent), motivo: r && r.reason, de: p.nome };
}

/** Envia pra todos. Um por vez, com pausa, pra não esbarrar em limite do provedor. */
async function enviaTodos() {
    const cfg = await configuracao();
    const fora = new Set(cfg.fora || []);
    const l = (await destinatarios()).filter((d) => !fora.has(d.email));
    let enviados = 0, falhas = 0;
    for (const d of l) {
        try {
            const m = await monta(d);
            if (!m) continue;
            const r = await sendTransactionalEmail({ to: d.email, subject: m.assunto, html: m.html });
            if (r && r.sent) enviados++; else falhas++;
        } catch (e) {
            falhas++;
            console.error('[relatorio-semanal]', d.email, e.message);
        }
        await new Promise((ok) => setTimeout(ok, 700));
    }
    console.log(`[relatorio-semanal] enviados ${enviados}, falhas ${falhas}, de ${l.length}`);
    return { enviados, falhas, total: l.length };
}

// Semana ISO no fuso de Brasília ("2026-W39"), pra não mandar duas vezes.
function semanaAtual() {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
    const d = new Date(p + 'T12:00:00Z');
    const dia = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - dia + 3);
    const s1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    const n = 1 + Math.round(((d - s1) / 864e5 - 3 + ((s1.getUTCDay() + 6) % 7)) / 7);
    return `${d.getUTCFullYear()}-W${String(n).padStart(2, '0')}`;
}

/**
 * Chamado de hora em hora pelo server.js. Só envia se estiver ativo, for
 * segunda depois das 9h em Brasília e ainda não tiver saído nesta semana.
 */
async function talvezEnvie() {
    const cfg = await configuracao();
    if (!cfg.ativo) return null;
    const agora = new Date();
    const dow = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(agora);
    const hora = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', hour12: false }).format(agora));
    const semana = semanaAtual();
    if (dow !== 'Mon' || hora < 9 || cfg.ultimaSemana === semana) return null;
    // Marca a semana num UPDATE só, condicionado: durante um deploy rodam duas
    // instâncias, e só a que conseguir marcar envia.
    const { rowCount } = await pool.query(`
        UPDATE afiliado_config
           SET valor = valor || jsonb_build_object('ultimaSemana', $1::text, 'ultimo', $2::text), em = NOW()
         WHERE chave = $3 AND COALESCE(valor->>'ultimaSemana', '') <> $1`, [semana, agora.toISOString(), CHAVE]);
    if (!rowCount) return null;
    const r = await enviaTodos();
    await gravaConfiguracao({ ultimoResultado: r });
    return r;
}

module.exports = { configuracao, gravaConfiguracao, destinatarios, previa, teste, enviaTodos, talvezEnvie };
