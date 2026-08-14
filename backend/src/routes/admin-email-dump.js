/**
 * Dump de E-mail (look-alike) — monitoramento.
 *
 * ESTRATÉGIA: no checkout mandamos ao processador (PerfectPay/CenterPag) um
 * e-mail look-alike (typo determinístico) e guardamos o e-mail REAL no nosso
 * banco. O processador fica com uma caixa que o comprador não monitora ->
 * reduz reembolso "1 clique" na central. O postback resolve o look-alike de
 * volta pro real (resolveRealEmail) p/ entregar/CAPI no e-mail certo.
 *
 * Este endpoint mede a SAÚDE dessa mecânica em 3 frentes:
 *   1) Cobertura: entre leads/recargas com e-mail, quantos têm look-alike gerado.
 *   2) Proteção de vendas: cada venda aprovada é cruzada com o lead p/ classificar
 *      protegida / sem look-alike / não resolvida / sem lead.
 *   3) Lista de risco: vendas onde o e-mail real provavelmente vazou (ou onde a
 *      entrega vai pra caixa look-alike morta), pra ação manual.
 *
 * Funil (WhatsApp=leads, Instagram=insta_stalker_leads) e Console (zapspy_recharges)
 * vivem no MESMO banco, então dá pra medir tudo aqui.
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');

const TZ = 'America/Sao_Paulo';
// Janela [startDate, endDate] inclusiva, em horário de SP, sobre a coluna `col`.
const rangeOn = (col) => `${col} >= ($1::date)::timestamp AT TIME ZONE '${TZ}' AND ${col} < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}'`;
const RANGE = rangeOn('created_at');

function defaultRange(days = 7) {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
    const end = now.toISOString().slice(0, 10);
    const s = new Date(now);
    s.setDate(s.getDate() - (days - 1));
    return { startDate: s.toISOString().slice(0, 10), endDate: end };
}

const n = (v) => (v == null ? 0 : Number(v) || 0);
const pct = (num, den) => (den ? Math.round((1000 * num) / den) / 10 : null);

router.get('/api/admin/email-dump/stats', authenticateToken, async (req, res) => {
    const def = defaultRange(7);
    const startDate = (req.query.startDate || def.startDate).slice(0, 10);
    const endDate = (req.query.endDate || def.endDate).slice(0, 10);
    const p = [startDate, endDate];

    const out = { period: { startDate, endDate }, coverage: {}, sales: null, risk: [], generatedAt: new Date().toISOString() };

    // ---- 1) Cobertura (mecânica ativa?) ----
    // WhatsApp (leads)
    try {
        const r = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE email IS NOT NULL) AS with_email,
                    COUNT(*) FILTER (WHERE email IS NOT NULL AND email_checkout IS NOT NULL) AS with_lookalike
               FROM leads WHERE ${RANGE}`, p);
        const row = r.rows[0] || {};
        out.coverage.whatsapp = { withEmail: n(row.with_email), withLookalike: n(row.with_lookalike), pct: pct(n(row.with_lookalike), n(row.with_email)) };
    } catch (e) { out.coverage.whatsapp = { error: e.message }; }

    // Instagram (insta_stalker_leads)
    // IMPORTANTE: o ping de busca do funil de IG faz `SET created_at = NOW()` ao
    // reaproveitar a linha do visitante, então created_at NÃO reflete quando o
    // e-mail foi capturado (linhas antigas, pré-look-alike, reaparecem na janela
    // e derrubam a cobertura). Medimos pela janela do CONTATO (contact_captured_at),
    // que não é renovada pelos pings — é o instante real da captura do e-mail.
    try {
        const r = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE email IS NOT NULL) AS with_email,
                    COUNT(*) FILTER (WHERE email IS NOT NULL AND email_checkout IS NOT NULL) AS with_lookalike
               FROM insta_stalker_leads
              WHERE contact_captured_at IS NOT NULL AND ${rangeOn('contact_captured_at')}`, p);
        const row = r.rows[0] || {};
        out.coverage.instagram = { withEmail: n(row.with_email), withLookalike: n(row.with_lookalike), pct: pct(n(row.with_lookalike), n(row.with_email)) };
    } catch (e) { out.coverage.instagram = { error: e.message }; }

    // Console (zapspy_recharges) — recargas de crédito
    try {
        const r = await pool.query(
            `SELECT COUNT(*) AS total,
                    COUNT(*) FILTER (WHERE email_checkout IS NOT NULL) AS with_lookalike
               FROM zapspy_recharges WHERE ${RANGE}`, p);
        const row = r.rows[0] || {};
        out.coverage.console = { total: n(row.total), withLookalike: n(row.with_lookalike), pct: pct(n(row.with_lookalike), n(row.total)) };
    } catch (e) { out.coverage.console = { error: e.message }; }

    // ---- 2) Proteção de vendas + 3) Lista de risco ----
    // Classifica cada venda aprovada (exclui créditos, medidos à parte) cruzando
    // com os leads. Prioridade: não_resolvida (guardamos o look-alike como e-mail
    // do comprador -> entrega vai pra caixa morta) > protegida (real c/ look-alike
    // associado) > sem_lookalike (real sem look-alike) > sem_lead.
    try {
        const q = `
            WITH tx AS (
                SELECT lower(email) AS email, product, value, created_at,
                       (product ILIKE '%gram%') AS is_insta
                  FROM transactions
                 WHERE status = 'approved' AND email IS NOT NULL
                   AND product NOT ILIKE '%credit%'
                   AND ${RANGE}
            ),
            lk AS (
                SELECT lower(email_checkout) AS e FROM leads WHERE email_checkout IS NOT NULL
                UNION SELECT lower(email_checkout) FROM insta_stalker_leads WHERE email_checkout IS NOT NULL
            ),
            real_lk AS (
                SELECT lower(email) AS e FROM leads WHERE email IS NOT NULL AND email_checkout IS NOT NULL
                UNION SELECT lower(email) FROM insta_stalker_leads WHERE email IS NOT NULL AND email_checkout IS NOT NULL
            ),
            real_nolk AS (
                SELECT lower(email) AS e FROM leads WHERE email IS NOT NULL AND email_checkout IS NULL
                UNION SELECT lower(email) FROM insta_stalker_leads WHERE email IS NOT NULL AND email_checkout IS NULL
            ),
            classified AS (
                SELECT tx.*,
                    CASE
                        WHEN tx.email IN (SELECT e FROM lk) THEN 'nao_resolvida'
                        WHEN tx.email IN (SELECT e FROM real_lk) THEN 'protegida'
                        WHEN tx.email IN (SELECT e FROM real_nolk) THEN 'sem_lookalike'
                        ELSE 'sem_lead'
                    END AS state
                  FROM tx
            )
            SELECT * FROM classified`;
        const r = await pool.query(q, p);
        const rows = r.rows || [];
        const tally = () => ({ protegida: 0, sem_lookalike: 0, nao_resolvida: 0, sem_lead: 0, total: 0 });
        const all = tally(), wa = tally(), ig = tally();
        for (const row of rows) {
            all[row.state]++; all.total++;
            const b = row.is_insta ? ig : wa;
            b[row.state]++; b.total++;
        }
        out.sales = {
            all, whatsapp: wa, instagram: ig,
            protectedPct: pct(all.protegida, all.total),
        };
        // Lista de risco: tudo que não é "protegida" (mais recente primeiro).
        out.risk = rows
            .filter((x) => x.state !== 'protegida')
            .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
            .slice(0, 60)
            .map((x) => ({
                email: x.email,
                product: x.product,
                value: x.value,
                funnel: x.is_insta ? 'instagram' : 'whatsapp',
                state: x.state,
                created_at: x.created_at,
            }));
    } catch (e) {
        out.sales = { error: e.message };
    }

    res.json(out);
});

module.exports = router;
