'use strict';
/**
 * Placar das esteiras de e-mail: o que cada fluxo mandou e o que voltou.
 *
 * POR QUE ISTO EXISTE
 * As esteiras foram reescritas (copy do alvo, esteira nova de preço, ligação
 * visitante→lead consertada) e nenhuma dessas mudanças se paga se não der pra
 * saber se funcionou. O que existia era contagem de envio — quantos e-mails
 * saíram —, que é o número que menos importa: um blast de lista manda 60 mil e
 * rende menos que 300 e-mails de checkout abandonado.
 *
 * A MEDIDA QUE DECIDE
 * Receita por mil enviados. Ela põe fluxos de tamanho diferente na mesma régua
 * e é o que responde "onde vale a pena mandar mais". Abertura e clique entram
 * como diagnóstico — servem pra saber ONDE quebrou (assunto? copy? página?) —,
 * nunca como resultado.
 *
 * A HONESTIDADE DA ATRIBUIÇÃO
 * Contar toda compra que aconteceu depois do e-mail superestima: parte dessa
 * gente compraria de qualquer jeito. Por isso duas colunas separadas:
 *
 *   `compradores`  — comprou até 7 dias depois do envio. É atribuição por
 *                    janela, o padrão da casa, e é OTIMISTA de propósito.
 *   `holdout`      — a fatia sorteada que NÃO recebeu o e-mail (ver
 *                    REFUSAL_HOLDOUT_PCT e o campo status='holdout' em
 *                    email_dispatch_log). A diferença entre as duas taxas é o
 *                    ganho REAL do e-mail.
 *
 * Sem a segunda coluna, um fluxo que só mira gente que já ia comprar parece o
 * melhor de todos. Foi assim que a esteira de recusa de crédito passou meses
 * parecendo boa: 8% de cobertura e nenhum ganho medível sobre o controle.
 *
 * Moeda: sempre BRL, via receita-brl.js — o `value` de `transactions` não tem
 * coluna de moeda e converter errado já distorceu o painel antes.
 */

const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');
const { receitaBrlSql } = require('../lib/receita-brl');

// Janela de atribuição. 7 dias é o que a esteira leva pra terminar (e-mail 4
// sai em +120h), então janela menor cortaria a conversão dos últimos toques.
const JANELA_DIAS = 7;

/**
 * GET /api/admin/esteiras/placar?dias=30
 *
 * Uma linha por esteira, ordenada por receita por mil enviados.
 */
router.get('/api/admin/esteiras/placar', authenticateToken, async (req, res) => {
    const dias = Math.min(Math.max(parseInt(req.query.dias || '30', 10), 1), 180);
    try {
        const q = await pool.query(
            `WITH envio AS (
                 SELECT d.category, d.language, d.email_num, d.email, d.sent_at, d.status
                   FROM email_dispatch_log d
                  WHERE d.dispatched_at > NOW() - INTERVAL '${dias} days'
                    AND d.status IN ('sent', 'holdout')
             ),
             -- Uma compra por pessoa por esteira: sem isto quem compra front e
             -- três upsells contaria como quatro "compradores" e a taxa de
             -- conversão passaria de 100%.
             compra AS (
                 SELECT e.category, e.language, e.email, MIN(t.created_at) AS quando,
                        SUM(${receitaBrlSql('t.', { guardaNumerica: true })}) AS receita
                   FROM envio e
                   JOIN transactions t
                     ON LOWER(t.email) = LOWER(e.email)
                    AND LOWER(t.status) IN ('approved', 'paid', 'completed')
                    AND t.created_at >= e.sent_at
                    AND t.created_at < e.sent_at + INTERVAL '${JANELA_DIAS} days'
                  WHERE e.status = 'sent'
                  GROUP BY e.category, e.language, e.email
             ),
             abriu AS (
                 SELECT tr.category, tr.language, tr.email,
                        MAX(CASE WHEN ev.event_type = 'open'  THEN 1 ELSE 0 END) AS abriu,
                        MAX(CASE WHEN ev.event_type = 'click' THEN 1 ELSE 0 END) AS clicou
                   FROM email_tracking tr
                   JOIN email_tracking_events ev ON ev.track_id = tr.track_id
                  WHERE tr.created_at > NOW() - INTERVAL '${dias} days'
                  GROUP BY tr.category, tr.language, tr.email
             )
             SELECT e.category AS esteira,
                    COUNT(*) FILTER (WHERE e.status = 'sent')::int                     AS enviados,
                    COUNT(DISTINCT e.email) FILTER (WHERE e.status = 'sent')::int      AS pessoas,
                    COUNT(*) FILTER (WHERE e.status = 'holdout')::int                  AS holdout_enviados,
                    COALESCE(SUM(a.abriu), 0)::int                                     AS abriram,
                    COALESCE(SUM(a.clicou), 0)::int                                    AS clicaram,
                    COUNT(DISTINCT c.email)::int                                       AS compradores,
                    COALESCE(SUM(c.receita), 0)::numeric(14,2)                         AS receita_brl
               FROM envio e
               LEFT JOIN abriu a
                      ON a.category = e.category AND a.language = e.language AND a.email = e.email
               LEFT JOIN compra c
                      ON c.category = e.category AND c.language = e.language AND c.email = e.email
              GROUP BY e.category`
        );

        // A taxa do holdout precisa da MESMA janela de atribuição, então sai em
        // consulta própria: no agregado acima ela se misturaria com os enviados.
        const h = await pool.query(
            `SELECT d.category,
                    COUNT(DISTINCT d.email)::int AS pessoas,
                    COUNT(DISTINCT t.email)::int AS compradores
               FROM email_dispatch_log d
               LEFT JOIN transactions t
                      ON LOWER(t.email) = LOWER(d.email)
                     AND LOWER(t.status) IN ('approved', 'paid', 'completed')
                     AND t.created_at >= d.dispatched_at
                     AND t.created_at < d.dispatched_at + INTERVAL '${JANELA_DIAS} days'
              WHERE d.dispatched_at > NOW() - INTERVAL '${dias} days'
                AND d.status = 'holdout'
              GROUP BY d.category`
        );
        const controle = {};
        for (const r of h.rows) {
            controle[r.category] = {
                pessoas: r.pessoas,
                compradores: r.compradores,
                conversao: r.pessoas ? +(100 * r.compradores / r.pessoas).toFixed(2) : null,
            };
        }

        const esteiras = q.rows.map((r) => {
            const enviados = Number(r.enviados) || 0;
            const receita = Number(r.receita_brl) || 0;
            const ctrl = controle[r.esteira] || null;
            const conversao = r.pessoas ? +(100 * r.compradores / r.pessoas).toFixed(2) : null;
            return {
                esteira: r.esteira,
                enviados,
                pessoas: Number(r.pessoas) || 0,
                abriram: Number(r.abriram) || 0,
                clicaram: Number(r.clicaram) || 0,
                compradores: Number(r.compradores) || 0,
                receita_brl: receita,
                // A régua que compara fluxos de tamanho diferente.
                receita_por_mil: enviados ? +(1000 * receita / enviados).toFixed(2) : 0,
                abertura_pct: enviados ? +(100 * r.abriram / enviados).toFixed(1) : null,
                clique_pct: enviados ? +(100 * r.clicaram / enviados).toFixed(1) : null,
                conversao_pct: conversao,
                holdout: ctrl,
                // O número que importa: quanto da conversão é MÉRITO do e-mail.
                // Sem holdout fica null em vez de zero — não medido e medido
                // como nulo são coisas diferentes.
                ganho_real_pp: ctrl && ctrl.conversao != null && conversao != null
                    ? +(conversao - ctrl.conversao).toFixed(2)
                    : null,
            };
        });

        // Ordena por receita por mil, não por receita absoluta: absoluta só
        // premia quem manda mais volume, que é a decisão errada. Foi por isso
        // que um blast de 180 mil ficava no topo rendendo 37x menos por e-mail
        // que a esteira de recusa.
        esteiras.sort((a, b) => b.receita_por_mil - a.receita_por_mil);

        res.json({ success: true, dias, janela_atribuicao_dias: JANELA_DIAS, esteiras });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * GET /api/admin/esteiras/saude
 *
 * Os números que precisam estar de pé pra qualquer esteira funcionar. Se o
 * placar acima desabar, é aqui que se olha primeiro — e nesta ordem.
 */
router.get('/api/admin/esteiras/saude', authenticateToken, async (_req, res) => {
    try {
        const vl = require('../services/visitor-link');
        const [ligacao, alvo, dominios, fila, entrega, entregaDia] = await Promise.all([
            // 1. A ligação visitante→lead. Ela sustenta toda esteira por
            // comportamento; a 34% a audiência da esteira de preço cai 85%.
            vl.cobertura(pool, { dias: 2 }),
            // 2. O dado que faz a copy funcionar.
            pool.query(
                `SELECT COUNT(*)::int AS leads,
                        COUNT(*) FILTER (WHERE target_phone IS NOT NULL AND target_phone <> '')::int AS com_alvo,
                        COUNT(*) FILTER (WHERE EXISTS (
                            SELECT 1 FROM profile_picture_cache p
                             WHERE p.phone = regexp_replace(COALESCE(leads.target_phone, ''), '\\D', '', 'g')
                               AND p.picture_data IS NOT NULL
                        ))::int AS com_foto
                   FROM leads
                  WHERE created_at > NOW() - INTERVAL '7 days'
                    AND email IS NOT NULL AND email <> ''`
            ).then((r) => r.rows[0]),
            // 3. O provedor. Sem domínio ativo a esteira de preço não tem por
            // onde sair — ela não tem campanha na ActiveCampaign.
            require('../services/resend-blast').listDomains().catch(() => []),
            // 4. Quanto cada esteira mandou nas últimas 24h. Zero numa esteira
            // que devia estar viva é o sintoma mais barato de detectar.
            pool.query(
                `SELECT category, COUNT(*)::int AS n
                   FROM email_dispatch_log
                  WHERE sent_at > NOW() - INTERVAL '24 hours' AND status = 'sent'
                  GROUP BY category ORDER BY 2 DESC`
            ).then((r) => r.rows),
            // 5. A ENTREGA de verdade. O quique tem duas naturezas que exigem
            // remédios opostos: endereço que não existe se resolve com validação;
            // bloqueio de reputação (Spamhaus na porta) NÃO — é o domínio
            // queimado, e nenhuma validação de lista conserta. Separar os dois
            // é o que impede de tratar queimadura de domínio como higiene de
            // lista (e vice-versa). Vem dos webhooks do Resend, que trazem o
            // código SMTP do provedor de destino no corpo do evento.
            pool.query(
                `SELECT
                    COUNT(*) FILTER (WHERE event_type = 'email.delivered')::int AS entregou,
                    COUNT(*) FILTER (WHERE event_type = 'email.bounced')::int    AS quicou,
                    COUNT(*) FILTER (WHERE event_type = 'email.bounced'
                        AND raw::text ILIKE '%spamhaus%')::int                   AS bloqueio_spamhaus,
                    COUNT(*) FILTER (WHERE event_type = 'email.bounced'
                        AND raw::text NOT ILIKE '%spamhaus%'
                        AND (raw::text ILIKE '%spam%' OR raw::text ILIKE '%blocked%'
                          OR raw::text ILIKE '%blacklist%' OR raw::text ILIKE '%reputation%'
                          OR raw::text ILIKE '%prohibited%'))::int              AS bloqueio_outro,
                    COUNT(*) FILTER (WHERE event_type = 'email.bounced'
                        AND (raw::text ILIKE '%does not exist%' OR raw::text ILIKE '%no such user%'
                          OR raw::text ILIKE '%unknown%' OR raw::text ILIKE '%invalid%'
                          OR raw::text ILIKE '%mailbox not found%'))::int        AS endereco_ruim,
                    COUNT(*) FILTER (WHERE event_type = 'email.bounced'
                        AND (raw::text ILIKE '%mailboxfull%' OR raw::text ILIKE '%quota%'
                          OR raw::text ILIKE '%over the limit%'))::int           AS caixa_cheia
                   FROM resend_events
                  WHERE created_at > NOW() - INTERVAL '7 days'`
            ).then((r) => r.rows[0]),
            // Tendência do bloqueio de reputação por dia: é o que diz se a
            // listagem está piorando ou cedendo. Um pico num dia (foi 621 em
            // 05/09) é o alarme; a queda sustentada é a prova de que parar o
            // frio funcionou.
            pool.query(
                `SELECT to_char(date_trunc('day', created_at), 'MM-DD') AS dia,
                        COUNT(*) FILTER (WHERE raw::text ILIKE '%spamhaus%'
                          OR raw::text ILIKE '%blocked%' OR raw::text ILIKE '%blacklist%'
                          OR raw::text ILIKE '%reputation%' OR raw::text ILIKE '%prohibited%')::int AS bloqueios
                   FROM resend_events
                  WHERE event_type = 'email.bounced'
                    AND created_at > NOW() - INTERVAL '14 days'
                  GROUP BY 1 ORDER BY 1`
            ).then((r) => r.rows),
        ]);

        res.json({
            success: true,
            ligacao_visitante_lead: {
                ...ligacao,
                // Abaixo disto a esteira de preço perde a maior parte do
                // público e a causa não é a copy — é a costura (visitor-link).
                saudavel: ligacao.pct_canon >= 70,
            },
            dados_do_alvo: {
                ...alvo,
                pct_com_alvo: alvo.leads ? +(100 * alvo.com_alvo / alvo.leads).toFixed(1) : 0,
                pct_com_foto: alvo.leads ? +(100 * alvo.com_foto / alvo.leads).toFixed(1) : 0,
            },
            resend: dominios.map((d) => ({
                from_email: d.from_email,
                ativo: d.active,
                liberado: d.liberado,
                finalidade: d.finalidade,
                resta_hoje: d.remaining_today,
                bounce_definitivo_pct: d.hard_bounce_pct,
                nota: d.last_note,
            })),
            enviados_24h: fila,
            entrega: (() => {
                const entregou = Number(entrega.entregou) || 0;
                const quicou = Number(entrega.quicou) || 0;
                const reputacao = (Number(entrega.bloqueio_spamhaus) || 0)
                    + (Number(entrega.bloqueio_outro) || 0);
                const total = entregou + quicou;
                return {
                    janela_dias: 7,
                    entregou,
                    quicou,
                    quique_pct: total ? +(100 * quicou / total).toFixed(1) : 0,
                    // A partição que decide o remédio.
                    bloqueio_reputacao: reputacao,
                    bloqueio_spamhaus: Number(entrega.bloqueio_spamhaus) || 0,
                    endereco_ruim: Number(entrega.endereco_ruim) || 0,
                    caixa_cheia: Number(entrega.caixa_cheia) || 0,
                    // Quanto do quique é domínio queimado (não conserta com
                    // validação). Perto de 0 = higiene resolve; alto = é o
                    // domínio, e só migrar/parar o frio muda.
                    pct_quique_por_reputacao: quicou ? +(100 * reputacao / quicou).toFixed(0) : 0,
                    // Bloqueio de reputação NÃO deveria existir num domínio são.
                    saudavel: quicou > 0 ? (reputacao / quicou) < 0.15 : true,
                    tendencia: entregaDia,
                };
            })(),
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

/**
 * GET /api/admin/esteiras/ac-bounce?dias=21
 *
 * Série diária de bounce/spam do ActiveCampaign (webhook -> ac_events).
 *
 * POR QUE ISTO EXISTE
 * Até 08/set o drip de recuperação tinha um furo: quando o Resend recusava um
 * endereço por qualidade (nunca validado / inválido), o envio CAÍA pra AC, que
 * não tem esse piso — então o endereço ruim saía pela AC e quicava LÁ. Era a
 * origem do bounce duro alto no Active. O fix (08/set) fecha isso: nunca_validado
 * reentra e é validado antes, invalid sai da esteira, e nada mais cai pra AC por
 * qualidade. Este endpoint é o termômetro do antes/depois — a linha de `bounces`
 * deve cair a partir de 09/set.
 */
const AC_FIX_DIA = '2026-09-08';
router.get('/api/admin/esteiras/ac-bounce', authenticateToken, async (req, res) => {
    const dias = Math.min(Math.max(parseInt(req.query.dias || '21', 10), 1), 90);
    try {
        const serie = await pool.query(`
            SELECT to_char((created_at AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS dia,
                   COUNT(*) FILTER (WHERE event_type IN ('bounce','hard_bounce')) AS bounces,
                   COUNT(*) FILTER (WHERE event_type IN ('spam','spamcomplaint')) AS spam,
                   COUNT(*) FILTER (WHERE event_type = 'unsubscribe') AS unsubs
              FROM ac_events
             WHERE created_at >= now() - make_interval(days => $1)
             GROUP BY 1
             ORDER BY 1
        `, [dias]);

        const linhas = serie.rows.map((r) => ({
            dia: r.dia,
            bounces: Number(r.bounces) || 0,
            spam: Number(r.spam) || 0,
            unsubs: Number(r.unsubs) || 0,
            pos_fix: r.dia > AC_FIX_DIA,
        }));

        // Média de bounce/dia antes x depois do fix (dias completos; hoje entra
        // como parcial e distorce, então marcamos separado).
        const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
        const antes = linhas.filter((l) => l.dia <= AC_FIX_DIA);
        const depois = linhas.filter((l) => l.dia > AC_FIX_DIA && l.dia < hoje);
        const media = (arr) => (arr.length ? +(arr.reduce((s, l) => s + l.bounces, 0) / arr.length).toFixed(1) : null);
        const mediaAntes = media(antes);
        const mediaDepois = media(depois);

        res.json({
            success: true,
            fix_dia: AC_FIX_DIA,
            janela_dias: dias,
            serie: linhas,
            resumo: {
                media_bounce_dia_antes: mediaAntes,
                media_bounce_dia_depois: mediaDepois,
                queda_pct: (mediaAntes && mediaDepois != null)
                    ? +(100 * (mediaAntes - mediaDepois) / mediaAntes).toFixed(1)
                    : null,
                dias_completos_pos_fix: depois.length,
                nota: depois.length === 0
                    ? 'Ainda sem dia completo pós-fix — reconferir a partir de 09/set.'
                    : null,
            },
        });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
