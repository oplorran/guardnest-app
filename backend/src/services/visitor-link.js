'use strict';
/**
 * Religa o visitante anônimo ao lead que deixou o e-mail.
 *
 * O PROBLEMA
 * `funnel_events` grava o comportamento (viu o preço, escolheu plano, clicou no
 * checkout) por `visitor_id`. `leads` grava o e-mail. Para disparar por
 * comportamento é preciso cruzar os dois — e o cruzamento estava quebrado.
 *
 * Existem dois formatos de identificador em circulação. O antigo,
 * `v_1788623289461_56dnfclkw`, fica em `leads.visitor_id`. O canônico,
 * `v_mtok4hnz_hmrpj63k7`, é o único que aparece em `funnel_events` — medido:
 * 100% dos eventos de `cta_view`, `plan_select` e `checkout_click` de 2 dias
 * estão no formato canônico, nenhum no antigo. A coluna que guardaria o
 * canônico no lead, `visitor_id_canon`, estava preenchida em 674 de 2.193 leads
 * (30,7%).
 *
 * A causa: o canônico nasce em `localStorage.zap_visitor_id`, e quem CRIA a
 * chave quando ela falta são páginas fundas do funil (chat.html,
 * conversas.html). A captura de e-mail só LÊ. Quem deixa o e-mail antes de
 * passar por uma dessas páginas grava lead sem canônico, e todo o comportamento
 * seguinte — justamente o que interessa — fica órfão.
 *
 * O CUSTO
 * O segmento "viu o preço e não escolheu plano" tem 659 pessoas/dia no
 * comportamento. Alcançáveis por e-mail, com a ligação como estava: 68/dia.
 *
 * A SOLUÇÃO EM DUAS CAMADAS
 * 1. Na origem: a captura de e-mail passa a CRIAR o canônico quando falta, em
 *    vez de só ler. Resolve daqui pra frente e é o caminho exato (mesma aba,
 *    mesmo navegador).
 * 2. Aqui: costura por IP + proximidade de tempo o que já está no banco e o que
 *    vier de página antiga em cache. Cobertura medida por IP: 88,6%.
 *
 * POR QUE COSTURAR POR IP É SEGURO AQUI
 * IP compartilhado (CGNAT, wi-fi de empresa) poderia ligar o lead ao visitante
 * errado. Por isso a costura só acontece quando o IP tem UM ÚNICO visitante
 * canônico na janela — havendo dois, o vínculo é ambíguo e o lead fica sem
 * ligação em vez de receber uma errada.
 *
 * O que um vínculo errado estragaria, na pior hipótese, é a CLASSIFICAÇÃO
 * (a pessoa entra no fluxo errado). O telefone do alvo na copy não depende
 * disto: ele vem de `leads.target_phone`, do próprio registro da pessoa.
 */

const JANELA_ANTES = '2 hours';
const JANELA_DEPOIS = '6 hours';

/**
 * Preenche `leads.visitor_id_canon` onde falta, casando por IP e tempo.
 *
 * Roda no cron. Idempotente: só toca em linha com a coluna nula, então
 * reexecutar não desfaz nem re-decide nada.
 */
async function costura(pool, { limite = 4000, dias = 30 } = {}) {
    const inicio = Date.now();
    const r = await pool.query(
        `WITH candidatos AS (
             SELECT l.id, l.ip_address, l.created_at
               FROM leads l
              WHERE l.visitor_id_canon IS NULL
                AND l.ip_address IS NOT NULL
                AND l.email IS NOT NULL AND l.email <> ''
                AND l.created_at > NOW() - INTERVAL '${dias} days'
              ORDER BY l.created_at DESC
              LIMIT $1
         ),
         casado AS (
             SELECT c.id,
                    -- Um único visitante canônico na janela, ou nada. É o que
                    -- impede o IP compartilhado de gerar vínculo errado.
                    (SELECT CASE WHEN COUNT(DISTINCT e.visitor_id) = 1
                                 THEN MIN(e.visitor_id) END
                       FROM funnel_events e
                      WHERE e.ip_address = c.ip_address
                        AND e.visitor_id LIKE 'v\\_m%'
                        AND e.created_at BETWEEN c.created_at - INTERVAL '${JANELA_ANTES}'
                                             AND c.created_at + INTERVAL '${JANELA_DEPOIS}'
                    ) AS canon
               FROM candidatos c
         )
         UPDATE leads
            SET visitor_id_canon = casado.canon
           FROM casado
          WHERE leads.id = casado.id
            AND casado.canon IS NOT NULL
            AND leads.visitor_id_canon IS NULL`,
        [limite]
    );
    return { costurados: r.rowCount, ms: Date.now() - inicio };
}

/**
 * Fragmento SQL do perfil de comportamento por visitante.
 *
 * Fica aqui, e não escrito à mão em cada query de audiência, porque foi
 * exatamente assim que a definição de checkout abandonado se espalhou por cinco
 * lugares e passou anos apontando pra um evento que o front não dispara mais.
 *
 * `janelaHoras` limita o quanto de histórico entra no agrupamento — é o que
 * mantém a varredura de `funnel_events` barata.
 */
function perfilSql(janelaHoras = 168) {
    return `
        SELECT e.visitor_id AS vid,
               MAX(CASE WHEN e.event_type = 'cta_view'       THEN 1 ELSE 0 END) AS viu_preco,
               MAX(CASE WHEN e.event_type = 'plan_select'    THEN 1 ELSE 0 END) AS escolheu_plano,
               MAX(CASE WHEN e.event_type = 'checkout_click' THEN 1 ELSE 0 END) AS clicou_checkout,
               MAX(CASE WHEN e.event_type = 'conversas_view' THEN 1 ELSE 0 END) AS viu_conversas,
               MAX(e.created_at) AS ultimo_evento
          FROM funnel_events e
         WHERE e.created_at > NOW() - INTERVAL '${Number(janelaHoras)} hours'
           AND e.visitor_id IS NOT NULL
         GROUP BY e.visitor_id`;
}

/** Cobertura da ligação, pro painel. Sem ela a regressão é invisível. */
async function cobertura(pool, { dias = 2 } = {}) {
    const r = await pool.query(
        `SELECT COUNT(*)::int AS leads,
                COUNT(visitor_id_canon)::int AS com_canon,
                COUNT(*) FILTER (
                    WHERE EXISTS (SELECT 1 FROM funnel_events e
                                   WHERE e.visitor_id = leads.visitor_id_canon
                                     AND e.event_type = 'cta_view')
                )::int AS com_comportamento
           FROM leads
          WHERE created_at > NOW() - INTERVAL '${dias} days'
            AND email IS NOT NULL AND email <> ''`
    );
    const l = r.rows[0];
    return {
        ...l,
        pct_canon: l.leads ? Math.round((l.com_canon / l.leads) * 1000) / 10 : 0,
        pct_comportamento: l.leads ? Math.round((l.com_comportamento / l.leads) * 1000) / 10 : 0,
    };
}

module.exports = { costura, perfilSql, cobertura };
