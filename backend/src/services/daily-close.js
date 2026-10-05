'use strict';

/**
 * Fechamento diário (23:59 BRT) das análises que acompanhamos pra decisão.
 *
 * - computeClose(dateStr): calcula as métricas A-G do DIA BRT (YYYY-MM-DD).
 * - storeClose: calcula e grava o snapshot em daily_closes (histórico).
 * - startAutoDrive: às 23:59 BRT grava o fechamento do dia; no boot, recupera
 *   o dia anterior se faltar. O painel lê "hoje" ao vivo + o histórico gravado.
 *
 * Tudo leitura do banco; se uma sub-consulta falhar, ela cai em 0 e o resto segue.
 *
 * Config: DAILY_TARGET_BRL (meta/dia, default 34300).
 */

const pool = require('../database');

const TZ = 'America/Sao_Paulo';
const V = "COALESCE(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0)";
const CRED = "(product ilike '%credit%' or product ilike '%credito%' or product ilike '%boost%' or product ilike '%recharge%' or product ilike '%recarga%')";
const FRONT_SQL = "('zapspy.ai','x ai monitor','gram detect','tinder detect')";
function target() { const n = parseInt(process.env.DAILY_TARGET_BRL || '34300', 10); return Number.isFinite(n) && n > 0 ? n : 34300; }

let tableReady = false;
async function ensureTable() {
    if (tableReady) return;
    await pool.query(`CREATE TABLE IF NOT EXISTS daily_closes (
        d date PRIMARY KEY,
        data jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )`).catch((e) => console.error('[daily-close] tabela:', e.message));
    tableReady = true;
}

function brtToday() { return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); } // YYYY-MM-DD
function brtYesterday() { const d = new Date(Date.now() - 86400000); return d.toLocaleDateString('en-CA', { timeZone: TZ }); }

async function q(sql, params) { try { const r = await pool.query(sql, params); return r.rows; } catch (e) { console.error('[daily-close] q:', e.message); return []; } }
async function q1(sql, params) { const rows = await q(sql, params); return rows[0] || {}; }
const num = (x) => Number(x || 0);
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

// Calcula TODAS as métricas do dia BRT (dateStr = 'YYYY-MM-DD').
async function computeClose(dateStr) {
    const d = [dateStr];
    const DAY = `(created_at AT TIME ZONE '${TZ}')::date = $1`;

    // A) Receita & meta
    const rev = await q1(`SELECT count(*)::int n, round(sum(${V}),0) total, round(sum(${V}) FILTER (WHERE ${CRED}),0) credito, round(avg(${V}),2) ticket
        FROM transactions WHERE status='approved' AND ${DAY}`, d);
    const porFunil = await q(`SELECT COALESCE(funnel_source,'?') src, COALESCE(funnel_language,'?') lang, count(*)::int n, round(sum(${V}),0) rev
        FROM transactions WHERE status='approved' AND ${DAY} GROUP BY 1,2 ORDER BY rev DESC NULLS LAST LIMIT 20`, d);

    // B) Crédito
    const credN = await q1(`SELECT count(*)::int n FROM transactions WHERE status='approved' AND ${DAY} AND ${CRED}`, d);
    const offer = await q1(`
        WITH offers AS (SELECT lower(t.email) email, min(se.created_at) fo FROM support_events se JOIN zapspy_tickets t ON t.id=se.ticket_id
            WHERE se.action='credit_offer' AND (se.created_at AT TIME ZONE '${TZ}')::date=$1 AND t.email IS NOT NULL AND t.email<>'' GROUP BY 1)
        SELECT (SELECT count(*) FROM support_events WHERE action='credit_offer' AND (created_at AT TIME ZONE '${TZ}')::date=$1)::int ofertas,
               count(*)::int ofertados,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM transactions tx WHERE lower(tx.email)=o.email AND tx.status='approved' AND tx.product ILIKE '%Spy App Credits%' AND tx.created_at>o.fo))::int converteram
        FROM offers o`, d);
    // Corte de ofertas por sentimento do ticket (valida o novo gatilho:
    // irritado deve tender a zero; calmo/frustrado concentram as ofertas).
    const offerSent = await q1(`
        SELECT count(*) FILTER (WHERE t.ai_sentiment='calmo' OR t.ai_sentiment IS NULL)::int calmo,
               count(*) FILTER (WHERE t.ai_sentiment='frustrado')::int frustrado,
               count(*) FILTER (WHERE t.ai_sentiment='irritado')::int irritado
        FROM support_events se JOIN zapspy_tickets t ON t.id=se.ticket_id
        WHERE se.action='credit_offer' AND (se.created_at AT TIME ZONE '${TZ}')::date=$1`, d);

    // C) Captura de leads
    const leads = await q1(`SELECT count(*)::int n, count(*) FILTER (WHERE whatsapp IS NOT NULL AND whatsapp<>'')::int wpp FROM leads WHERE ${DAY}`, d);
    const insta = await q1(`SELECT count(*) FILTER (WHERE email IS NOT NULL AND email<>'')::int contatos FROM insta_stalker_leads WHERE (contact_captured_at AT TIME ZONE '${TZ}')::date=$1`, d);
    const inval = await q1(`SELECT count(*)::int n, count(*) FILTER (WHERE ev.sendable=false)::int inv
        FROM leads l LEFT JOIN email_validation ev ON ev.email=lower(l.email) WHERE (l.created_at AT TIME ZONE '${TZ}')::date=$1`, d);

    // D) Ativação (compradores de front do dia que já têm conta no console)
    const act = await q1(`
        WITH b AS (SELECT DISTINCT lower(email) email FROM transactions WHERE status='approved' AND ${DAY} AND lower(product) IN ${FRONT_SQL} AND email IS NOT NULL)
        SELECT count(*)::int compradores, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM zapspy_users u WHERE lower(u.email)=b.email))::int acessaram FROM b`, d);

    // E) Chargeback & retenção
    const cb = await q1(`SELECT count(*) FILTER (WHERE status='chargeback')::int cbs, count(*) FILTER (WHERE status='refunded')::int refs, count(*) FILTER (WHERE status='approved')::int apr FROM transactions WHERE ${DAY}`, d);
    const ret = await q1(`SELECT count(*) FILTER (WHERE retention_accepted_at IS NOT NULL AND (retention_accepted_at AT TIME ZONE '${TZ}')::date=$1)::int aceitas,
        count(*) FILTER (WHERE retention_offer_credits>0 AND (updated_at AT TIME ZONE '${TZ}')::date=$1)::int ofertas FROM zapspy_tickets`, d);

    // F) Suporte / IA
    const sup = await q1(`SELECT count(*)::int novos, count(*) FILTER (WHERE ai_reply_claimed_at IS NOT NULL)::int com_ia FROM zapspy_tickets WHERE (created_at AT TIME ZONE '${TZ}')::date=$1`, d);
    const fr = await q1(`WITH f AS (SELECT t.created_at, (SELECT min(m.created_at) FROM zapspy_ticket_messages m WHERE m.ticket_id=t.id AND m.sender='staff') fs
        FROM zapspy_tickets t WHERE (t.created_at AT TIME ZONE '${TZ}')::date=$1)
        SELECT round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (fs-created_at))/60) FILTER (WHERE fs IS NOT NULL))::numeric,1) mediana FROM f`, d);
    const csat = await q1(`SELECT count(*)::int respondidos, round(avg(NULLIF(score,0))::numeric,2) media FROM support_csat WHERE (created_at AT TIME ZONE '${TZ}')::date=$1`, d);

    // G) Disparos
    const dispTot = await q1(`SELECT count(*)::int n FROM email_dispatch_log WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date=$1`, d);
    const dispCat = await q(`SELECT category, count(*)::int n FROM email_dispatch_log WHERE status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date=$1 GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, d);

    // H) Acesso por WhatsApp (Z-API) — enviado/entregue/lido do dia. Tabela pode
    // não existir ainda (criada no 1º envio); q() cai em [] e tudo vira 0.
    const wa = await q1(`SELECT count(*)::int enviados,
        count(*) FILTER (WHERE status IN ('RECEIVED','DELIVERED','READ','PLAYED'))::int entregues,
        count(*) FILTER (WHERE status IN ('READ','PLAYED'))::int lidos,
        count(*) FILTER (WHERE status='FAILED')::int falhas
        FROM zapi_sends WHERE (sent_at AT TIME ZONE '${TZ}')::date=$1`, d);

    // I) Otimizações — acompanhamento dos experimentos (antes × depois no histórico):
    //  · primeiras recargas = efeito do +50% visível na vitrine
    //  · recovery_v4 bônus = conversões da cauda (cada grant = 1 venda do front vinda do recovery_v4)
    //  · recusa t1/t2 = 1º toque (instantâneo) vs 2º toque (follow-up novo)
    const rec1 = await q1(`WITH f AS (SELECT lower(email) email, min(approved_at) fa
        FROM zapspy_recharges WHERE status='approved' AND email IS NOT NULL AND email<>'' GROUP BY 1)
        SELECT count(*) FILTER (WHERE (fa AT TIME ZONE '${TZ}')::date=$1)::int primeiras FROM f`, d);
    const recv4 = await q1(`SELECT count(*)::int grants, COALESCE(sum(credits),0)::int creditos
        FROM zapspy_owed_credits WHERE package_id LIKE 'recovery_v4%' AND (created_at AT TIME ZONE '${TZ}')::date=$1`, d);
    const refup = await q1(`SELECT count(*) FILTER (WHERE email_num=1)::int t1, count(*) FILTER (WHERE email_num=2)::int t2
        FROM email_dispatch_log WHERE category IN ('credit_refusal','upsell_refusal') AND status='sent' AND (sent_at AT TIME ZONE '${TZ}')::date=$1`, d);

    const total = num(rev.total), credito = num(rev.credito);
    return {
        receita: { total, credito, front: total - credito, vendas: num(rev.n), ticket: num(rev.ticket), meta: target(), pct_meta: pct(total, target()), por_funil: porFunil },
        credito: { receita: credito, vendas: num(credN.n), ia: { ofertas: num(offer.ofertas), ofertados: num(offer.ofertados), converteram: num(offer.converteram), pct: pct(num(offer.converteram), num(offer.ofertados)), por_sentimento: { calmo: num(offerSent.calmo), frustrado: num(offerSent.frustrado), irritado: num(offerSent.irritado) } } },
        leads: { total: num(leads.n), com_whatsapp: num(leads.wpp), pct_whatsapp: pct(num(leads.wpp), num(leads.n)), insta_contatos: num(insta.contatos), email_invalido_pct: pct(num(inval.inv), num(inval.n)) },
        ativacao: { compradores: num(act.compradores), acessaram: num(act.acessaram), pct: pct(num(act.acessaram), num(act.compradores)) },
        chargeback: { chargebacks: num(cb.cbs), refunds: num(cb.refs), aprovados: num(cb.apr), pct: pct(num(cb.cbs), num(cb.apr) + num(cb.cbs)), retencao_aceitas: num(ret.aceitas), retencao_ofertas: num(ret.ofertas) },
        suporte: { tickets: num(sup.novos), com_ia: num(sup.com_ia), pct_ia: pct(num(sup.com_ia), num(sup.novos)), resp_mediana_min: num(fr.mediana), csat_respondidos: num(csat.respondidos), csat_media: csat.media != null ? Number(csat.media) : null },
        disparos: { total: num(dispTot.n), categorias: dispCat },
        whatsapp: { enviados: num(wa.enviados), entregues: num(wa.entregues), lidos: num(wa.lidos), falhas: num(wa.falhas), pct_entregue: pct(num(wa.entregues), num(wa.enviados)), pct_lido: pct(num(wa.lidos), num(wa.enviados)) },
        otimizacoes: {
            recarga_primeiras: num(rec1.primeiras),
            recovery_bonus: num(recv4.grants),
            recovery_creditos: num(recv4.creditos),
            recusa_t1: num(refup.t1),
            recusa_t2: num(refup.t2),
        },
    };
}

async function storeClose(dateStr) {
    await ensureTable();
    const data = await computeClose(dateStr);
    await pool.query(`INSERT INTO daily_closes (d, data) VALUES ($1,$2)
        ON CONFLICT (d) DO UPDATE SET data=$2, updated_at=now()`, [dateStr, data]).catch((e) => console.error('[daily-close] store:', e.message));
    console.log(`📅 [daily-close] fechamento gravado ${dateStr}: receita R$${data.receita.total} (${data.receita.pct_meta}% da meta)`);
    return data;
}

// Payload pro painel: HOJE ao vivo + histórico gravado dos dias anteriores.
async function getPayload(days) {
    await ensureTable();
    const n = Math.min(90, Math.max(1, Number(days) || 14));
    const hojeStr = brtToday();
    const hoje = await computeClose(hojeStr).catch(() => ({}));
    const hist = await q(`SELECT to_char(d,'YYYY-MM-DD') d, data FROM daily_closes WHERE d < $1 ORDER BY d DESC LIMIT $2`, [hojeStr, n]);
    return { ok: true, hoje: { d: hojeStr, ...hoje }, historico: hist };
}

let rodando = false, lastStored = null;
async function tick() {
    if (rodando) return; rodando = true;
    try {
        const now = new Date();
        const brt = new Date(now.toLocaleString('en-US', { timeZone: TZ }));
        const dateStr = brtToday();
        // Janela 23:59 BRT: grava o fechamento do dia (1x por dia).
        if (brt.getHours() === 23 && brt.getMinutes() >= 59 && lastStored !== dateStr) {
            await storeClose(dateStr);
            lastStored = dateStr;
        }
    } catch (e) { console.error('[daily-close] tick:', e.message); }
    finally { rodando = false; }
}

async function bootCatchUp() {
    try {
        await ensureTable();
        const y = brtYesterday();
        const has = await q(`SELECT 1 FROM daily_closes WHERE d=$1`, [y]);
        if (!has.length) { await storeClose(y); console.log('📅 [daily-close] recuperou fechamento de ontem', y); }
    } catch (e) { console.error('[daily-close] bootCatchUp:', e.message); }
}

function startAutoDrive() {
    console.log(`📅 [daily-close] fechamento diário ativo (23:59 ${TZ}, meta R$${target()}/dia)`);
    setInterval(tick, 60 * 1000);
    setTimeout(bootCatchUp, 20 * 1000);
}

module.exports = { ensureTable, computeClose, storeClose, getPayload, startAutoDrive };
