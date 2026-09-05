const express = require('express');
const router = express.Router();
const pool = require('../database');
const { authenticateToken } = require('../middleware');

const TZ = 'America/Sao_Paulo';
const APPROVED_TX = `lower(status) IN ('approved','paid','completed')`;

// Margens que VOCÊ fica por categoria (fração do bruto). Ajustável por env.
// - afiliado: você paga 80% de comissão ao mentorado-afiliado → fica com 20%.
// - recuperação de e-mail: base própria, sem comissão → ~100%.
// - créditos/upsell de console: produto seu, sem comissão → 100%.
// - direto/produtor: seu tráfego, sem afiliado → ~100% (menos custo de ads).
const MARGINS = {
    afiliado: clampFrac(process.env.LUCRO_MARGIN_AFILIADO, 0.20),
    recuperacao: clampFrac(process.env.LUCRO_MARGIN_RECUPERACAO, 1.0),
    creditos: clampFrac(process.env.LUCRO_MARGIN_CREDITOS, 1.0),
    direto: clampFrac(process.env.LUCRO_MARGIN_DIRETO, 1.0),
};
function clampFrac(v, def) {
    const n = parseFloat(v);
    return Number.isFinite(n) && n >= 0 && n <= 1 ? n : def;
}

const CACHE_TTL_MS = 60 * 1000;
let cache = { at: 0, data: null };

// Fatia do produtor nas vendas em que o array `commission` não veio no postback.
// Medido sobre as vendas que TÊM o array: a PerfectPay retém ~11% e o resto é
// nosso quando não há afiliado. Só se aplica ao resíduo (créditos de postbacks
// antigos), então errar aqui move pouco — mas deixar em 100% inflaria o lucro.
const FATIA_PRODUTOR = clampFrac(process.env.LUCRO_FATIA_PRODUTOR, 0.89);

// Classificação de moeda: live traz currency_enum_key; backfill infere por
// idioma/país (PT/Brasil = BRL, resto = USD). EUR minoritário cai em USD.
const CUR_EXPR = `coalesce(
    nullif(upper(raw_data->>'currency_enum_key'),''),
    CASE WHEN funnel_language='pt' OR raw_data->>'País'='Brasil' THEN 'BRL' ELSE 'USD' END)`;

// Categoria de margem por venda. Prioridade: créditos > recuperação > afiliado > direto.
const CAT_EXPR = `CASE
        WHEN prod LIKE '%credit%' OR prod LIKE '%console boost%' OR prod LIKE '%crédit%' OR prod LIKE '%credito%' THEN 'creditos'
        WHEN is_rec OR prod LIKE '%email%' THEN 'recuperacao'
        WHEN fs ILIKE 'ppa%' OR meta_src LIKE 'ppa%' OR vendedor='Afiliado' THEN 'afiliado'
        ELSE 'direto'
    END`;

async function buildLucroReal() {
    const out = { margins: MARGINS };

    // Uma query pesada: cada venda aprovada (15d) por dia × categoria × moeda.
    const rows = (await pool.queryRetry(`
        WITH clk AS (
            SELECT DISTINCT lower(et.email) AS email, e.created_at AS t
            FROM email_tracking_events e JOIN email_tracking et ON et.track_id = e.track_id
            WHERE e.event_type='click' AND e.created_at >= now() - interval '30 days' AND et.email IS NOT NULL
        ),
        tx AS (
            SELECT id, lower(email) AS email, created_at AS t,
                   (created_at AT TIME ZONE '${TZ}')::date AS dia,
                   lower(coalesce(product,'')) AS prod,
                   coalesce(funnel_source,'') AS fs,
                   lower(coalesce(raw_data->'metadata'->>'src', raw_data->>'src','')) AS meta_src,
                   coalesce(raw_data->>'Vendedor','') AS vendedor,
                   ${CUR_EXPR} AS cur,
                   coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0) AS val
            FROM transactions
            WHERE ${APPROVED_TX} AND email IS NOT NULL
              AND created_at >= (now() AT TIME ZONE '${TZ}')::date - 14
        ),
        -- "essa venda veio de quem clicou num e-mail nos 7 dias anteriores?"
        -- Era um EXISTS correlacionado, que fazia o Postgres varrer o CTE clk
        -- uma vez POR VENDA: 4.582 vendas x 3.150 cliques = 14 milhões de
        -- comparações num CTE sem índice. Levava 17,7s e o endpoint devolvia
        -- HTTP 500 ("Query read timeout", teto de 20s). Como LEFT JOIN o
        -- planejador constrói UMA tabela hash de e-mails e resolve em 0,4s --
        -- 44x mais rápido, com saída idêntica (conferido: 54 grupos, 4.582
        -- vendas, mesma quebra por categoria).
        f AS (
            SELECT tx.*, coalesce(bool_or(clk.t >= tx.t - interval '7 days' AND clk.t <= tx.t), false) AS is_rec
            FROM tx LEFT JOIN clk ON clk.email = tx.email
            GROUP BY tx.id, tx.email, tx.t, tx.dia, tx.prod, tx.fs, tx.meta_src, tx.vendedor, tx.cur, tx.val
        )
        SELECT dia::text AS dia, ${CAT_EXPR} AS categoria,
               CASE WHEN cur IN ('USD','EUR','BRL') THEN cur ELSE 'USD' END AS cur,
               count(*)::int AS vendas, round(sum(val),2)::float AS bruto
        FROM f GROUP BY 1,2,3 ORDER BY 1,2,3`)).rows;

    // Recargas in-console. A fonte NÃO é separada de transactions como se
    // supunha: a recarga passa pela PerfectPay e volta pelo postback como
    // produto 'Spy App Credits', que o CAT_EXPR classifica em 'creditos'. Num
    // dia típico 65 das 66 recargas estão nas duas tabelas com o mesmo
    // sale_code, e a página somava as duas — a mesma compra entrando duas vezes
    // no lucro, no bucket de 100% de margem, que é justamente o que ela usa pra
    // argumentar que os motores próprios carregam o resultado.
    //
    // O NOT EXISTS deixa aqui só o resíduo: recarga aprovada no console cujo
    // postback ainda não chegou (ou não chegou nunca). Some quase tudo, e é
    // isso que a correção significa — o número que a página mostrava era o
    // dobro do real nesse bucket.
    const rech = (await pool.queryRetry(`
        SELECT (r.approved_at AT TIME ZONE '${TZ}')::date::text AS dia,
               CASE WHEN upper(r.currency) IN ('USD','EUR','BRL') THEN upper(r.currency) ELSE 'USD' END AS cur,
               count(*)::int AS vendas, round(coalesce(sum(r.amount_cents),0)/100.0,2)::float AS bruto
        FROM zapspy_recharges r
        WHERE r.status='approved' AND r.approved_at >= (now() AT TIME ZONE '${TZ}')::date - 14
          AND NOT EXISTS (
              SELECT 1 FROM transactions t
               WHERE t.transaction_id = r.sale_code
                  OR t.transaction_id = 'PP_' || r.sale_code)
        GROUP BY 1,2 ORDER BY 1,2`)).rows;

    // Funil de recarga do console (dinheiro 100% seu): iniciadas -> aprovadas,
    // taxa de aprovacao, e abandono recuperavel (pending) x recuperado pelo nudge.
    const rechFunnel = (await pool.queryRetry(`
        SELECT (created_at AT TIME ZONE '${TZ}')::date::text AS dia,
               count(*)::int AS iniciadas,
               count(*) FILTER (WHERE status='approved')::int AS aprovadas,
               count(*) FILTER (WHERE status='pending')::int AS pendentes,
               count(*) FILTER (WHERE status='pending' AND recovery_emailed_at IS NOT NULL)::int AS emailadas
        FROM zapspy_recharges
        WHERE created_at >= (now() AT TIME ZONE '${TZ}')::date - 14
        GROUP BY 1 ORDER BY 1`)).rows;

    // Recuperacao pelo nudge (30d): dos pending, quantos foram e-mailados e
    // quantos viraram approved depois (mesmo e-mail) = dinheiro recuperado.
    const rechRecovery = (await pool.queryRetry(`
        SELECT count(*)::int AS pending_total,
               count(*) FILTER (WHERE recovery_emailed_at IS NOT NULL)::int AS emailados,
               count(*) FILTER (WHERE EXISTS (
                   SELECT 1 FROM zapspy_recharges a
                   WHERE lower(a.email)=lower(r.email) AND a.status='approved' AND a.created_at >= r.created_at
               ))::int AS recuperados
        FROM zapspy_recharges r
        WHERE r.status='pending' AND r.created_at >= now() - interval '30 days'`)).rows[0] || {};

    // Ativação de créditos: o gatilho de maior alavanca. Recarga por nº de
    // análises rodadas — 1ª análise multiplica a recarga ~10x. Mostra também
    // quantos novos compradores têm crédito e NUNCA rodaram (alvo do nudge).
    const activation = (await pool.queryRetry(`
        WITH an AS (SELECT lower(email) AS email, count(*)::int n FROM zapspy_analyses GROUP BY 1),
             rc AS (SELECT DISTINCT lower(email) AS email FROM zapspy_recharges WHERE status='approved')
        SELECT CASE WHEN coalesce(an.n,0)=0 THEN '0' WHEN an.n=1 THEN '1' ELSE '2+' END AS runs,
               count(*)::int AS users,
               count(*) FILTER (WHERE rc.email IS NOT NULL)::int AS recharged
        FROM zapspy_users u
        LEFT JOIN an ON an.email=lower(u.email)
        LEFT JOIN rc ON rc.email=lower(u.email)
        GROUP BY 1 ORDER BY 1`)).rows;

    const activationTarget = (await pool.queryRetry(`
        SELECT count(*)::int AS n FROM zapspy_users u
        WHERE u.credits >= 80 AND u.email IS NOT NULL
          AND u.created_at > now() - interval '10 days'
          AND NOT EXISTS (SELECT 1 FROM zapspy_analyses a WHERE lower(a.email)=lower(u.email))`)).rows[0] || {};

    // A/B do welcome grant (200 controle vs 120 variante). Coorte gravada no
    // ref do ledger pelo console. Só aparece no painel quando o teste roda
    // (CREDITS_WELCOME_AB_PCT>0 no console) e a coorte B tem usuários.
    const welcomeAb = (await pool.queryRetry(`
        WITH g AS (
            SELECT DISTINCT lower(email) AS email, ref
            FROM zapspy_credit_ledger
            WHERE reason='welcome' AND ref IN ('welcome_a','welcome_b')
        ),
        rc AS (SELECT DISTINCT lower(email) AS email FROM zapspy_recharges WHERE status='approved')
        SELECT g.ref AS cohort, count(*)::int AS users,
               count(*) FILTER (WHERE rc.email IS NOT NULL)::int AS recharged
        FROM g LEFT JOIN rc ON rc.email=g.email
        GROUP BY 1 ORDER BY 1`)).rows;

    // ---- Separação por dono da venda, lida da comissão REAL ----
    //
    // O resto desta página estima o lucro aplicando MARGINS por categoria, e a
    // categoria vem de heurística (`fs ILIKE 'ppa%'`). Isso quebrou em 29/08,
    // quando `funnel_source` foi normalizado de PPA25xxx pra 'perfectpay': a
    // partir daí venda de mentorado passou a cair em 'direto' e ser contada
    // como 100% nossa. Aqui não há palpite — o array `commission` do postback
    // diz nominalmente quem recebeu o quê:
    //   affiliation_type_enum_key='affiliate' → a venda é do mentorado
    //   affiliation_type_enum_key='producer'  → é a nossa parte, em dinheiro
    //
    // As três séries respondem a pergunta que o bruto não responde: quanto do
    // dia veio de tráfego de mentorado (onde ficamos com ~19%) e quanto veio de
    // canal próprio — crédito, e-mail, upsell — onde ficamos com ~87%. Um dia
    // pode cair no bruto e subir no bolso, e o contrário também.
    //
    // Fonte é só `transactions`: 65 das 66 recargas de um dia típico também
    // estão lá com o mesmo sale_code, então somar `zapspy_recharges` aqui
    // contaria a mesma compra duas vezes.
    const COMM = `COALESCE(raw_data::jsonb->'commission','[]'::jsonb)`;
    const split = (await pool.queryRetry(`
        WITH tx AS (
            SELECT (created_at AT TIME ZONE '${TZ}')::date AS dia,
                   CASE WHEN ${CUR_EXPR} IN ('USD','EUR','BRL') THEN ${CUR_EXPR} ELSE 'USD' END AS cur,
                   coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0) AS val,
                   jsonb_array_length(${COMM}) > 0 AS tem_array,
                   EXISTS (SELECT 1 FROM jsonb_array_elements(${COMM}) c
                            WHERE c->>'affiliation_type_enum_key' = 'affiliate') AS de_mentorado,
                   coalesce((SELECT SUM((c->>'commission_amount')::numeric)
                               FROM jsonb_array_elements(${COMM}) c
                              WHERE c->>'affiliation_type_enum_key' = 'producer'), 0) AS nossa_parte
            FROM transactions
            WHERE ${APPROVED_TX}
              AND created_at >= (now() AT TIME ZONE '${TZ}')::date - 14
        )
        SELECT dia::text AS dia, cur,
               round(sum(val) FILTER (WHERE de_mentorado), 2)::float AS mentor_bruto,
               round(sum(nossa_parte) FILTER (WHERE de_mentorado), 2)::float AS minha_comissao,
               round(sum(CASE WHEN de_mentorado THEN 0
                              WHEN tem_array THEN nossa_parte
                              ELSE val * ${FATIA_PRODUTOR} END), 2)::float AS meu_proprio,
               count(*) FILTER (WHERE de_mentorado)::int AS vendas_mentor,
               count(*) FILTER (WHERE NOT de_mentorado)::int AS vendas_minhas,
               -- Quantas vendas do dia trazem o array. O postback só começou a
               -- mandar commission em 28/08; nos dias anteriores TODA venda
               -- sai como "sem afiliado" e a série própria fica inflada. Sem
               -- este contador o gráfico desenharia um penhasco em 28/08 que
               -- é da instrumentação, não do negócio — exatamente o tipo de
               -- artefato que motivou esta página a existir.
               count(*) FILTER (WHERE tem_array)::int AS vendas_com_array
        FROM tx GROUP BY 1,2 ORDER BY 1,2`)).rows;

    // De onde vem a receita própria. Serve pra responder "o que caiu?" sem
    // precisar abrir o banco: se o total próprio afunda, é aqui que aparece
    // qual motor parou — crédito, upsell de crédito ou e-mail.
    //
    // O e-mail é atribuído por CLIQUE, não por utm_medium. A etiqueta subconta
    // o canal por um fator de 2,6: em 04/09 ela contou US$ 615 onde o clique
    // contou US$ 1.582. O motivo é que a maior parte da receita de e-mail não
    // vem da venda clicada — vem da esteira depois dela, e essa não herda utm.
    // Medir pela etiqueta fazia o motor de MAIOR margem (87%) parecer o que
    // estava caindo, quando quem caiu foi o upsell de crédito.
    //
    // Crédito e upsell vêm do produto, que é confiável, e são testados antes do
    // e-mail: uma recarga vinda de e-mail conta como crédito. Os baldes não se
    // sobrepõem, e "e-mail" é a receita de e-mail FORA da esteira de crédito.
    const splitFontes = (await pool.queryRetry(`
        WITH clk AS (
            SELECT DISTINCT lower(et.email) AS email, e.created_at AS t
            FROM email_tracking_events e JOIN email_tracking et ON et.track_id = e.track_id
            WHERE e.event_type='click' AND e.created_at >= now() - interval '30 days' AND et.email IS NOT NULL
        ),
        tx AS (
            SELECT id, lower(email) AS email, created_at AS t, product,
                   (created_at AT TIME ZONE '${TZ}')::date AS dia,
                   CASE WHEN jsonb_array_length(${COMM}) > 0
                        THEN coalesce((SELECT SUM((c->>'commission_amount')::numeric)
                                         FROM jsonb_array_elements(${COMM}) c
                                        WHERE c->>'affiliation_type_enum_key' = 'producer'), 0)
                        ELSE coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0) * ${FATIA_PRODUTOR}
                   END AS meu
            FROM transactions
            WHERE ${APPROVED_TX} AND email IS NOT NULL
              AND created_at >= (now() AT TIME ZONE '${TZ}')::date - 14
              AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(${COMM}) c
                               WHERE c->>'affiliation_type_enum_key' = 'affiliate')
        ),
        -- LEFT JOIN + bool_or em vez de EXISTS correlacionado: o planejador
        -- monta uma hash de e-mails uma vez, em vez de varrer clk por venda.
        -- Mesmo motivo (e mesmo ganho) documentado na query principal acima.
        f AS (
            SELECT tx.*, coalesce(bool_or(clk.t >= tx.t - interval '7 days' AND clk.t <= tx.t), false) AS de_email
            FROM tx LEFT JOIN clk ON clk.email = tx.email
            GROUP BY tx.id, tx.email, tx.t, tx.product, tx.dia, tx.meu
        )
        SELECT dia::text AS dia,
               CASE
                   WHEN product ILIKE 'CU%Console Boost%' THEN 'upsell_credito'
                   WHEN product ILIKE '%credit%' OR product ILIKE '%crédit%' THEN 'credito'
                   WHEN de_email THEN 'email'
                   ELSE 'outros'
               END AS fonte,
               round(sum(meu), 2)::float AS meu_proprio,
               count(*)::int AS vendas
        FROM f GROUP BY 1,2 ORDER BY 1,2`)).rows;

    // ---- Receita por campanha, com a jornada inteira ----
    //
    // A informação de campanha nunca foi perdida na normalização de
    // funnel_source: ela está em raw_data.metadata (utm_campaign, utm_content,
    // utm_term), presente em 63% das vendas aprovadas. Só nunca foi lida.
    //
    // Duas decisões que o dado impõe:
    //
    // 1. A jornada é costurada pelo e-mail. O upsell não carrega utm — 3% no
    //    funil, 0% no upsell de crédito — então medir só a venda que traz utm
    //    mede a porta de entrada e ignora a esteira, que é a maior parte do
    //    dinheiro. A campanha de um comprador é a da primeira compra dele.
    //
    // 2. Ordena por LÍQUIDO, não por receita. Campanha de mentorado deixa ~19%
    //    com a casa e canal próprio deixa ~87%: por receita bruta o topo da
    //    lista seria ocupado justamente pelo que menos paga. Ordenar errado
    //    aqui faz cortar a campanha certa e escalar a errada.
    const CAMP_TX = `
        SELECT lower(email) em, created_at t,
               coalesce(NULLIF(regexp_replace(value,'[^0-9.]','','g'),'')::numeric,0) val,
               raw_data::jsonb->'metadata'->>'utm_campaign' camp,
               raw_data::jsonb->'metadata'->>'ref' ref,
               raw_data::jsonb->'metadata'->>'utm_source' fonte,
               raw_data::jsonb->'metadata'->>'utm_term' posic,
               EXISTS (SELECT 1 FROM jsonb_array_elements(${COMM}) c
                        WHERE c->>'affiliation_type_enum_key'='affiliate') de_mentorado,
               coalesce((SELECT SUM((c->>'commission_amount')::numeric)
                           FROM jsonb_array_elements(${COMM}) c
                          WHERE c->>'affiliation_type_enum_key'='producer'), 0) nosso,
               jsonb_array_length(${COMM}) > 0 tem_arr
          FROM transactions
         WHERE ${APPROVED_TX} AND email IS NOT NULL
           AND created_at >= (now() AT TIME ZONE '${TZ}')::date - 14`;

    const campanhas = (await pool.queryRetry(`
        WITH tx AS (${CAMP_TX}),
        porta AS (
            SELECT DISTINCT ON (em) em, camp, ref, fonte, de_mentorado
              FROM tx WHERE COALESCE(camp, ref) IS NOT NULL
             ORDER BY em, t ASC),
        jornada AS (
            SELECT p.camp, p.ref, p.fonte, p.de_mentorado, p.em,
                   SUM(x.val) receita,
                   SUM(CASE WHEN x.tem_arr THEN x.nosso ELSE x.val * ${FATIA_PRODUTOR} END) liquido,
                   COUNT(*) compras
              FROM porta p JOIN tx x ON x.em = p.em
             GROUP BY 1,2,3,4,5)
        SELECT COALESCE(camp, ref) AS campanha, fonte,
               COUNT(*)::int AS compradores,
               round(SUM(receita), 2)::float AS receita,
               round(SUM(liquido), 2)::float AS liquido,
               round(SUM(liquido)/COUNT(*), 2)::float AS liquido_por_comprador,
               round(SUM(compras)::numeric/COUNT(*), 2)::float AS compras_por_comprador,
               -- Fração de mentorado em vez de um sim/não: uma campanha pode
               -- ter entrada mista, e é a fração que explica o líquido baixo.
               round(100.0 * COUNT(*) FILTER (WHERE de_mentorado)/COUNT(*), 0)::int AS pct_mentorado
          FROM jornada GROUP BY 1,2
         HAVING COUNT(*) >= 4
         ORDER BY liquido DESC`)).rows;

    // Posicionamento: o eixo em que a decisão é acionável sem abrir o gerenciador.
    const posicionamentos = (await pool.queryRetry(`
        WITH tx AS (${CAMP_TX}),
        porta AS (
            SELECT DISTINCT ON (em) em, posic, de_mentorado
              FROM tx WHERE posic IS NOT NULL ORDER BY em, t ASC)
        SELECT p.posic AS posicionamento,
               COUNT(DISTINCT p.em)::int AS compradores,
               round(SUM(x.val), 2)::float AS receita,
               round(SUM(CASE WHEN x.tem_arr THEN x.nosso ELSE x.val * ${FATIA_PRODUTOR} END), 2)::float AS liquido,
               round(SUM(CASE WHEN x.tem_arr THEN x.nosso ELSE x.val * ${FATIA_PRODUTOR} END)
                     / COUNT(DISTINCT p.em), 2)::float AS liquido_por_comprador
          FROM porta p JOIN tx x ON x.em = p.em
         GROUP BY 1 HAVING COUNT(DISTINCT p.em) >= 4
         ORDER BY liquido DESC`)).rows;

    out.rows = rows;
    out.split = split;
    out.splitFontes = splitFontes;
    out.campanhas = campanhas;
    out.posicionamentos = posicionamentos;
    out.fatiaProdutor = FATIA_PRODUTOR;
    out.recharges = rech;
    out.rechargeFunnel = rechFunnel;
    out.rechargeRecovery = rechRecovery;
    out.activation = activation;
    out.activationTarget = activationTarget;
    out.welcomeAb = welcomeAb;
    return { success: true, tz: TZ, generatedAt: new Date().toISOString(), ...out };
}

router.get('/api/admin/lucro-real', authenticateToken, async (req, res) => {
    try {
        const force = req.query.force === '1';
        const now = Date.now();
        if (!force && cache.data && (now - cache.at) < CACHE_TTL_MS) {
            return res.json({ ...cache.data, cached: true, ageMs: now - cache.at });
        }
        const data = await buildLucroReal();
        cache = { at: now, data };
        res.json({ ...data, cached: false, ageMs: 0 });
    } catch (e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

module.exports = router;
