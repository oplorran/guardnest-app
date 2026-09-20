'use strict';
/**
 * RELATÓRIO DIÁRIO DE VENDA POR E-MAIL — COM ATRIBUIÇÃO REAL.
 *
 * POR QUE EXISTE
 * O painel "Vendas por Fonte" usa last-touch: quem clica no e-mail mas já viu um
 * anúncio antes é creditado a FB/N/A, e o e-mail "some" (medido em 20/09: o
 * painel mostrava 3 vendas de e-mail no dia em que a atribuição real por clique
 * apontava 14 compradores / R$954). Decisão de negócio (quanto investir em
 * e-mail) tomada em cima do painel é decisão em cima de número errado.
 *
 * O QUE MEDE (todo dia de manhã, sobre o DIA ANTERIOR completo, TZ BRT):
 *  1) Atribuição REAL: comprou ontem E clicou num blast nos 7 dias anteriores.
 *     É o número honesto — não depende de UTM sobreviver no checkout.
 *  2) Por campanha (checkout_sessions.utm_campaign): onde a UTM sobreviveu, pra
 *     saber QUAL esteira converteu.
 *  3) Produtos EXC (os produtos de disparo) vendidos no dia.
 *
 * Trava 1×/dia por data-BRT (ops_daily_alerts, à prova de restart). Destino:
 * SUPPORT_ALERT_TO || ADMIN_EMAIL. Kill switch: EMAIL_SALES_REPORT=0.
 */

const pool = require('../database');
const { sendTransactionalEmail, isConfigured: emailConfigurado } = require('./transactional-mailer');

const TZ = process.env.APP_TZ || 'America/Sao_Paulo';
const HORA_ENVIO = Number(process.env.EMAIL_SALES_REPORT_HOUR || 8); // manhã BRT
const JANELA_CLIQUE_DIAS = Number(process.env.EMAIL_SALES_CLICK_WINDOW || 7);
const INTERVALO_MS = 60 * 60 * 1000; // checa de hora em hora

// value (transactions) e sale_tx_value (checkout_sessions) são texto: limpa e
// converte com segurança, senão sum() estoura em "R$ 37,00".
const V = `coalesce(nullif(regexp_replace(value::text,'[^0-9.]','','g'),'')::numeric,0)`;
const SV = `coalesce(nullif(regexp_replace(sale_tx_value::text,'[^0-9.]','','g'),'')::numeric,0)`;

// Campanhas/fontes que são e-mail. Casado por padrão (não lista fixa) pra
// esteira nova entrar sozinha no relatório.
const EMAIL_MATCH = `(
    utm_source ILIKE 'email%' OR utm_source ILIKE '%ac%' OR utm_source ILIKE 'resend' OR utm_medium = 'email'
    OR utm_campaign ILIKE '%blast%' OR utm_campaign ILIKE '%base%' OR utm_campaign ILIKE '%opener%'
    OR utm_campaign ILIKE '%clicker%' OR utm_campaign ILIKE '%recovery%' OR utm_campaign ILIKE '%cross%'
    OR utm_campaign ILIKE '%abandon%' OR utm_campaign ILIKE '%cancelled%'
)`;

const brl = (n) => `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function coletar() {
    // Denominador: tudo que foi aprovado ontem (TZ).
    const total = (await pool.query(`
        SELECT count(*)::int vendas, coalesce(sum(${V}),0)::numeric receita
        FROM transactions
        WHERE status='approved'
          AND (created_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1`, [TZ])).rows[0];

    // Atribuição REAL: comprou ontem E clicou num blast nos N dias anteriores.
    const real = (await pool.query(`
        WITH compras AS (
            SELECT lower(email) email, ${V} v FROM transactions
            WHERE status='approved' AND email IS NOT NULL
              AND (created_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1
        ), cliques AS (
            SELECT DISTINCT lower(t.email) email
            FROM email_tracking_events e JOIN email_tracking t ON t.track_id=e.track_id
            WHERE e.event_type='click'
              AND e.created_at > (now() AT TIME ZONE $1)::date - ($2::int + 1)
        )
        SELECT count(DISTINCT c.email)::int compradores, coalesce(sum(c.v),0)::numeric receita
        FROM compras c JOIN cliques k ON k.email=c.email`, [TZ, JANELA_CLIQUE_DIAS])).rows[0];

    // Por campanha (onde a UTM sobreviveu no checkout).
    const porCampanha = (await pool.query(`
        SELECT coalesce(nullif(utm_campaign,''),'(sem campanha)') campanha,
               count(*)::int vendas, coalesce(sum(${SV}),0)::numeric receita
        FROM checkout_sessions
        WHERE sale_is_approved = true
          AND (sale_resolved_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1
          AND ${EMAIL_MATCH}
        GROUP BY 1 ORDER BY 3 DESC LIMIT 15`, [TZ])).rows;

    // Produtos EXC (os produtos de disparo) vendidos ontem.
    const porProduto = (await pool.query(`
        SELECT product, count(*)::int vendas, coalesce(sum(${V}),0)::numeric receita
        FROM transactions
        WHERE status='approved' AND product ILIKE 'EXC -%'
          AND (created_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1
        GROUP BY 1 ORDER BY 3 DESC`, [TZ])).rows;

    // Abertura por campanha da COORTE de ontem: dos que receberam ontem, quantos
    // abriram (evento de open, casado por categoria). email_tracking infla o
    // absoluto (prefetch do Apple MPP), então o valor vale RELATIVO — comparar
    // assunto A vs B e esteira vs esteira, não como taxa humana absoluta.
    // HAVING >= 50 corta categoria pequena que só faria ruído.
    const porAbertura = (await pool.query(`
        WITH sent AS (
            SELECT category, lower(email) email FROM email_dispatch_log
            WHERE status='sent'
              AND (sent_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date - 1
              AND category LIKE 'blast_%' AND category NOT LIKE 'blast_app_console%'
            GROUP BY 1,2
        ), opened AS (
            SELECT DISTINCT t.category, lower(t.email) email
            FROM email_tracking t JOIN email_tracking_events e ON e.track_id = t.track_id
            WHERE e.event_type='open' AND e.created_at > now() - interval '2 days'
        )
        SELECT s.category,
               count(*)::int enviados,
               count(*) FILTER (WHERE o.email IS NOT NULL)::int abriram,
               round(100.0*count(*) FILTER (WHERE o.email IS NOT NULL)/nullif(count(*),0),1) abertura_pct
        FROM sent s LEFT JOIN opened o ON o.email=s.email AND o.category=s.category
        GROUP BY 1 HAVING count(*) >= 50
        ORDER BY enviados DESC LIMIT 15`, [TZ])).rows;

    const diaRow = (await pool.query(`SELECT ((now() AT TIME ZONE $1)::date - 1)::text d`, [TZ])).rows[0];
    return { dia: diaRow.d, total, real, porCampanha, porProduto, porAbertura };
}

function montarHtml(r) {
    const totRec = Number(r.total.receita || 0);
    const realRec = Number(r.real.receita || 0);
    const pct = totRec > 0 ? Math.round((realRec / totRec) * 100) : 0;
    const linhasCamp = r.porCampanha.length
        ? r.porCampanha.map((c) => `<tr><td style="padding:6px 10px;border-top:1px solid #eee;">${c.campanha}</td>
<td style="padding:6px 10px;border-top:1px solid #eee;text-align:right;">${c.vendas}</td>
<td style="padding:6px 10px;border-top:1px solid #eee;text-align:right;">${brl(c.receita)}</td></tr>`).join('')
        : `<tr><td colspan="3" style="padding:10px;color:#888;">Nenhuma venda com UTM de e-mail sobrevivente.</td></tr>`;
    const linhasProd = r.porProduto.length
        ? r.porProduto.map((p) => `<tr><td style="padding:6px 10px;border-top:1px solid #eee;">${p.product}</td>
<td style="padding:6px 10px;border-top:1px solid #eee;text-align:right;">${p.vendas}</td>
<td style="padding:6px 10px;border-top:1px solid #eee;text-align:right;">${brl(p.receita)}</td></tr>`).join('')
        : `<tr><td colspan="3" style="padding:10px;color:#888;">Nenhum produto EXC vendido.</td></tr>`;
    const linhasAbr = (r.porAbertura && r.porAbertura.length)
        ? r.porAbertura.map((a) => `<tr><td style="padding:6px 10px;border-top:1px solid #eee;">${a.category}</td>
<td style="padding:6px 10px;border-top:1px solid #eee;text-align:right;">${a.enviados}</td>
<td style="padding:6px 10px;border-top:1px solid #eee;text-align:right;font-weight:bold;">${a.abertura_pct}%</td></tr>`).join('')
        : `<tr><td colspan="3" style="padding:10px;color:#888;">Sem coorte de ontem com volume suficiente.</td></tr>`;
    return `<!doctype html><html><body style="margin:0;background:#f4f5f7;">
<div style="max-width:640px;margin:0 auto;padding:28px 20px;font-family:Arial,sans-serif;color:#1a1a2e;">
<div style="background:#fff;border-radius:12px;padding:28px;border:1px solid #e5e7eb;">
<p style="margin:0 0 4px;font-size:12px;color:#2563eb;text-transform:uppercase;letter-spacing:.06em;font-weight:bold;">Venda por e-mail · atribuição real</p>
<p style="margin:0 0 18px;font-size:15px;color:#6b7280;">Dia ${r.dia} (fuso ${TZ})</p>
<div style="display:flex;gap:16px;flex-wrap:wrap;margin:0 0 22px;">
<div style="flex:1;min-width:160px;background:#f0f7ff;border-radius:10px;padding:16px;">
<p style="margin:0 0 4px;font-size:12px;color:#6b7280;">E-MAIL (real: comprou + clicou em ${JANELA_CLIQUE_DIAS}d)</p>
<p style="margin:0;font-size:26px;font-weight:bold;">${r.real.compradores} vendas</p>
<p style="margin:4px 0 0;font-size:16px;color:#2563eb;font-weight:bold;">${brl(realRec)} · ${pct}% do dia</p></div>
<div style="flex:1;min-width:160px;background:#f7f7f9;border-radius:10px;padding:16px;">
<p style="margin:0 0 4px;font-size:12px;color:#6b7280;">TOTAL DO DIA (todas as fontes)</p>
<p style="margin:0;font-size:26px;font-weight:bold;">${r.total.vendas} vendas</p>
<p style="margin:4px 0 0;font-size:16px;color:#111;font-weight:bold;">${brl(totRec)}</p></div>
</div>
<p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#374151;">Por campanha de e-mail (UTM sobrevivente)</p>
<table style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 22px;">
<tr><th style="text-align:left;padding:6px 10px;color:#6b7280;font-weight:600;">Campanha</th>
<th style="text-align:right;padding:6px 10px;color:#6b7280;font-weight:600;">Vendas</th>
<th style="text-align:right;padding:6px 10px;color:#6b7280;font-weight:600;">Receita</th></tr>
${linhasCamp}</table>
<p style="margin:0 0 8px;font-size:13px;font-weight:bold;color:#374151;">Produtos de disparo (EXC) vendidos</p>
<table style="width:100%;border-collapse:collapse;font-size:13px;">
<tr><th style="text-align:left;padding:6px 10px;color:#6b7280;font-weight:600;">Produto</th>
<th style="text-align:right;padding:6px 10px;color:#6b7280;font-weight:600;">Vendas</th>
<th style="text-align:right;padding:6px 10px;color:#6b7280;font-weight:600;">Receita</th></tr>
${linhasProd}</table>
<p style="margin:22px 0 8px;font-size:13px;font-weight:bold;color:#374151;">Abertura por campanha (coorte de ontem)</p>
<table style="width:100%;border-collapse:collapse;font-size:13px;">
<tr><th style="text-align:left;padding:6px 10px;color:#6b7280;font-weight:600;">Campanha</th>
<th style="text-align:right;padding:6px 10px;color:#6b7280;font-weight:600;">Enviados</th>
<th style="text-align:right;padding:6px 10px;color:#6b7280;font-weight:600;">Abertura</th></tr>
${linhasAbr}</table>
<p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#9ca3af;border-top:1px solid #e5e7eb;padding-top:14px;">
A caixa azul é o número honesto de venda: não depende da UTM chegar no checkout. O painel "Vendas por Fonte" subconta e-mail porque usa last-touch. A abertura acima vale RELATIVO (assunto A vs B, esteira vs esteira) — o absoluto é inflado pelo prefetch do Apple Mail.</p>
</div></div></body></html>`;
}

function montarTexto(r) {
    const totRec = Number(r.total.receita || 0);
    const realRec = Number(r.real.receita || 0);
    const pct = totRec > 0 ? Math.round((realRec / totRec) * 100) : 0;
    const camp = r.porCampanha.map((c) => `  - ${c.campanha}: ${c.vendas} vendas, ${brl(c.receita)}`).join('\n') || '  (nenhuma)';
    const prod = r.porProduto.map((p) => `  - ${p.product}: ${p.vendas} vendas, ${brl(p.receita)}`).join('\n') || '  (nenhum)';
    const abr = (r.porAbertura && r.porAbertura.length)
        ? r.porAbertura.map((a) => `  - ${a.category}: ${a.abertura_pct}% (${a.abriram}/${a.enviados})`).join('\n')
        : '  (sem coorte com volume)';
    return `Venda por e-mail — dia ${r.dia} (${TZ})\n\n`
        + `E-MAIL (atribuição real: comprou + clicou em ${JANELA_CLIQUE_DIAS}d): ${r.real.compradores} vendas, ${brl(realRec)} (${pct}% do dia)\n`
        + `TOTAL do dia (todas as fontes): ${r.total.vendas} vendas, ${brl(totRec)}\n\n`
        + `Por campanha de e-mail:\n${camp}\n\nProdutos EXC:\n${prod}\n\n`
        + `Abertura por campanha (relativo, coorte de ontem):\n${abr}\n`;
}

// Claim 1×/dia por data-BRT, à prova de restart (a própria linha é a trava).
async function reivindicaDia(kind) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ops_daily_alerts (
            kind TEXT NOT NULL, day DATE NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (kind, day))`).catch(() => {});
    const r = await pool.query(
        `INSERT INTO ops_daily_alerts (kind, day) VALUES ($1, (now() AT TIME ZONE $2)::date)
         ON CONFLICT DO NOTHING`, [kind, TZ]).catch(() => ({ rowCount: 0 }));
    return r.rowCount === 1;
}

function horaLocal() {
    const h = parseInt(new Date().toLocaleString('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }), 10);
    return Number.isFinite(h) ? (h % 24) : -1;
}

async function tick() {
    if (process.env.EMAIL_SALES_REPORT === '0') return { skipped: 'disabled' };
    if (horaLocal() < HORA_ENVIO) return { skipped: 'cedo' };
    const to = (process.env.SUPPORT_ALERT_TO || process.env.ADMIN_EMAIL || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) || !emailConfigurado()) {
        return { skipped: 'sem_destino' };
    }
    // Reivindica ANTES de montar: se falhar o envio, não reenvia no mesmo dia
    // (evita spam de relatório); o log grita o erro pra investigação manual.
    if (!(await reivindicaDia('email_sales_report'))) return { skipped: 'ja_hoje' };
    try {
        const r = await coletar();
        await sendTransactionalEmail({
            to,
            subject: `📧 Venda por e-mail ${r.dia}: ${r.real.compradores} vendas · ${brl(r.real.receita)} (real)`,
            text: montarTexto(r),
            html: montarHtml(r),
        });
        console.log(`📧 [email-sales-report] enviado (${r.dia}) para ${to}: ${r.real.compradores} vendas reais`);
        return { enviado: true, dia: r.dia };
    } catch (e) {
        console.error('[email-sales-report] falhou:', e.message);
        return { erro: e.message };
    }
}

function startAutoDrive() {
    setTimeout(() => tick().catch((e) => console.error('[email-sales-report] tick:', e.message)), 90 * 1000).unref();
    setInterval(() => tick().catch((e) => console.error('[email-sales-report] tick:', e.message)), INTERVALO_MS).unref();
    console.log(`📧 [email-sales-report] ligado (envio diário às ${HORA_ENVIO}h ${TZ}, janela de clique ${JANELA_CLIQUE_DIAS}d)`);
}

module.exports = { startAutoDrive, tick, coletar };
