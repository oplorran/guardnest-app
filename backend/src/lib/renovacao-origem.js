'use strict';

/**
 * Renovação de assinatura chega no webhook SEM atribuição: `metadata` todo null,
 * `commission` vazio, `affiliateCode`/`affiliateId` null. O único fio que sobra é
 * `conversionData.subscriptionRenewal.originOrderId`, que aponta pro pedido que
 * assinou.
 *
 * Consequências sem isso (medido em 30 dias): 70 renovações cuja origem era venda
 * de afiliado ficaram com capi = SKIPPED_NOT_META, nenhuma foi pro pixel do
 * afiliado e nenhuma contou no placar dele — o Painel/PerfectPay mostram a venda,
 * aqui ela some.
 *
 * Aqui o pedido de origem é lido e a atribuição dele é RESTAURADA no payload da
 * renovação, para o resto do handler (pixel por affiliate_code, gate de sinal
 * pago, placar) funcionar sem saber que é renovação.
 *
 * `_origemRenovacao` é gravado no raw_data como carimbo: guarda o id do pedido de
 * origem e os campos de atribuição dela. Serve ao catch-up do CAPI e à
 * ressincronização das renovações que já foram marcadas como puladas.
 */

function payloadData(body) {
    return (body && body._paggins && body._paggins.data) || null;
}

function isRenewal(body) {
    const d = payloadData(body);
    return !!(d && d.conversionData && d.conversionData.subscriptionRenewal);
}

function originOrderId(body) {
    const d = payloadData(body);
    const r = d && d.conversionData && d.conversionData.subscriptionRenewal;
    return (r && r.originOrderId) || null;
}

function affiliateCodeOf(raw) {
    if (!raw) return null;
    const d = (raw._paggins && raw._paggins.data) || raw;
    const comm = Array.isArray(raw.commission) ? raw.commission : [];
    const c = comm.find((x) => x && (x.affiliation_type_enum_key === 'affiliate' || x.affiliation_type_enum === '5'));
    return (c && c.affiliation_code) || d.affiliateCode || null;
}

/**
 * Comissão da renovação, tirada da origem e proporcional ao valor cobrado (a
 * renovação pode vir com desconto). Sem isso o placar contaria a venda com
 * comissão ZERO — 21,31 viram 0,00 no relatório do afiliado.
 */
function comissaoDaOrigem(raw, totalRenovacao) {
    const od = payloadData(raw) || {};
    const ac = parseFloat(od.affiliateCommission);
    let v = null;
    if (Number.isFinite(ac) && ac > 0) {
        const tOrig = parseFloat(od.totalAmount);
        const tDest = parseFloat(totalRenovacao);
        v = (Number.isFinite(tOrig) && tOrig > 0 && Number.isFinite(tDest) && tDest > 0)
            ? ac * (tDest / tOrig)
            : ac;
    } else {
        const comm = Array.isArray(raw.commission) ? raw.commission : [];
        const c = comm.find((x) => x && (x.affiliation_type_enum_key === 'affiliate' || x.affiliation_type_enum === '5'));
        const ca = c && parseFloat(c.commission_amount);
        if (Number.isFinite(ca) && ca > 0) v = ca;
    }
    return v == null ? null : Math.round(v * 100) / 100;
}

const COLS_ORIGEM = `transaction_id, email, product, created_at, raw_data`;

/**
 * Sinal pago de Meta guardado numa venda (metadata e conversionData). Usado para
 * PONTUAR candidatos a origem: entre dois pedidos do mesmo assinante, o que
 * carrega clique pago vale mais que o que veio de e-mail/orgânico.
 */
function sinalDe(raw) {
    if (!raw) return { fbc: null, fbp: null, fbclid: null, utm_source: null, atk: null };
    const d = payloadData(raw) || {};
    const cv = d.conversionData || {};
    const md = raw.metadata || {};
    return {
        atk: md.atk || cv.atk || null,
        fbc: md._fbc || md.fbc || cv._fbc || cv.fbc || cv.zs_fbc || null,
        fbp: md._fbp || md.fbp || cv._fbp || cv.fbp || cv.zs_fbp || null,
        fbclid: md.fbclid || cv.fbclid || null,
        utm_source: md.utm_source || cv.utm_source || null,
    };
}

/** Quanto um candidato serve de origem: afiliado e clique pago pesam mais. */
function pontuar(row) {
    const raw = row.raw_data || {};
    const s = sinalDe(raw);
    let p = 0;
    if (affiliateCodeOf(raw)) p += 3;
    if (hasPaidSignal(s)) p += 3;
    if (Array.isArray(raw.commission) && raw.commission.length > 0) p += 1;
    return p;
}

/**
 * Família do produto: `Gram Detect AFF` e `Gram Detect` são o MESMO funil, mas
 * como texto são produtos diferentes. Comparar por igualdade pura deixava a
 * assinatura inicial de fora e a renovação sem origem. A família é o começo do
 * nome normalizado, curto o suficiente para casar AFF/Credits/"| 2027 - 50%"
 * sem juntar funis distintos.
 */
function familiaDoProduto(produto) {
    return String(produto || '')
        .toLowerCase()
        .replace(/\s*\|.*$/, '')
        .replace(/\b(aff|credits?|\d+[\d.]*)\b.*$/, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .split(' ')
        .slice(0, 2)
        .join(' ');
}

/**
 * Pedido de origem da renovação (o pedido que assinou).
 *
 * O match direto por `orderId` cobre só parte dos casos: em ciclo de recorrência
 * o `originOrderId` da renovação costuma apontar para o pedido da COBRANÇA
 * anterior, não para a venda que abriu a assinatura, e há UUID legado que não
 * existe em lugar nenhum. Antes o null aqui deixava a renovação sem carimbo,
 * sem sinal pago e permanentemente em SKIPPED_NOT_META.
 *
 * Por isso a busca desce em cascata — orderId, globalOrderId, subscriptionId,
 * e por último mesmo e-mail + mesmo produto antes da cobrança — e fica com o
 * candidato de maior pontuação (afiliado/clique pago), desempatando pelo mais
 * recente.
 *
 * `dicas` é opcional para não quebrar chamadas antigas: só `ligarOrigem` e
 * `backfill` passam, e sempre com dados do PRÓPRIO payload da renovação.
 */
async function buscarOrigem(pool, originId, dicas = {}) {
    const { subscriptionId = null, email = null, product = null, antesDe = null, profundidade = 0 } = dicas || {};
    if (!originId && !subscriptionId && !(email && product)) return null;

    const candidatos = [];
    const buscar = async (sql, args) => {
        try {
            const r = await pool.query(sql, args);
            for (const row of r.rows) {
                if (!candidatos.some((c) => c.transaction_id === row.transaction_id)) candidatos.push(row);
            }
        } catch (e) {
            console.error('renovacao-origem: buscarOrigem:', e.message);
        }
    };

    if (originId) {
        const id = String(originId);
        await buscar(
            `SELECT ${COLS_ORIGEM} FROM transactions
              WHERE raw_data->'_paggins'->'data'->>'orderId' = $1
              ORDER BY created_at ASC LIMIT 1`, [id]);
        await buscar(
            `SELECT ${COLS_ORIGEM} FROM transactions
              WHERE raw_data->'_paggins'->'data'->>'globalOrderId' = $1
              ORDER BY created_at ASC LIMIT 1`, [id]);
    }

    if (subscriptionId) {
        const sub = String(subscriptionId);
        // Só pedidos ANTERIORES à cobrança: a própria renovação também carrega o
        // subscriptionId e serviria de origem de si mesma.
        await buscar(
            `SELECT ${COLS_ORIGEM} FROM transactions
              WHERE (raw_data->'_paggins'->'data'->'conversionData'->'subscriptionRenewal'->>'subscriptionId' = $1
                     OR raw_data->'_paggins'->'data'->>'subscriptionId' = $1)
                AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
              ORDER BY created_at ASC LIMIT 5`, [sub, antesDe]);
    }

    // Último recurso: mesmo e-mail no MESMO funil, antes da cobrança. Restringir
    // ao funil evita casar assinatura antiga de outro produto do mesmo comprador,
    // mas a comparação é por FAMÍLIA — a venda inicial chega como "Gram Detect
    // AFF" e a renovação como "Gram Detect", e igualdade pura não casava.
    // O candidato precisa ter comissão OU clique pago: sem nenhum dos dois não
    // serve de origem (é só outra cobrança vazia).
    if (!candidatos.length && email && product) {
        const familia = familiaDoProduto(product);
        if (familia) {
            const r = await pool.query(
                `SELECT ${COLS_ORIGEM} FROM transactions
                  WHERE LOWER(email) = LOWER($1)
                    AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
                  ORDER BY created_at DESC LIMIT 25`, [email, antesDe]);
            for (const row of r.rows) {
                if (familiaDoProduto(row.product) !== familia) continue;
                const raw = row.raw_data || {};
                const temComissao = Array.isArray(raw.commission) && raw.commission.length > 0;
                if (!temComissao && !hasPaidSignal(sinalDe(raw))) continue;
                if (!candidatos.some((c) => c.transaction_id === row.transaction_id)) candidatos.push(row);
                if (candidatos.length >= 5) break;
            }
        }
    }

    if (!candidatos.length) return null;
    candidatos.sort((a, b) => pontuar(b) - pontuar(a));

    // A origem achada pode ser OUTRA renovação (a cobrança anterior da mesma
    // assinatura): ela também não traz atribuição, então a cadeia continua até o
    // pedido que assinou. Sem isso a renovação fica carimbada apontando para uma
    // cobrança igualmente vazia e o gate de sinal pago segue barrando.
    // A parada é o SINAL PAGO, não a presença de commission: uma cobrança
    // intermediária pode ter código de afiliado e nenhum clique, e o pixel certo
    // está mais atrás ainda.
    const melhor = candidatos[0];
    const melhorRaw = melhor.raw_data || {};
    if (!hasPaidSignal(sinalDe(melhorRaw)) && profundidade < 3) {
        const md = payloadData(melhorRaw) || {};
        const mrenov = (md.conversionData && md.conversionData.subscriptionRenewal) || {};
        const anterior = await buscarOrigem(pool, mrenov.originOrderId || null, {
            subscriptionId: mrenov.subscriptionId || md.subscriptionId || subscriptionId,
            email,
            product,
            // Nunca sobe para depois do pedido que já falhou, senão a cadeia
            // circulariza entre duas cobranças irmãs.
            antesDe: melhor.created_at,
            profundidade: profundidade + 1,
        });
        if (anterior && hasPaidSignal(sinalDe(anterior.raw_data || {}))) return anterior;
        if (anterior && !affiliateCodeOf(melhorRaw)) return anterior;
    }
    return melhor;
}

/**
 * Restaura a atribuição da origem no payload da renovação. Não sobrescreve o que
 * já veio: só preenche o que está vazio.
 * Retorna { origem, affiliateCode, renovacao }.
 */
async function ligarOrigem(pool, { body, transactionId, email = null, product = null, antesDe = null }) {
    const d = payloadData(body);
    const renovacao = isRenewal(body);
    const out = { origem: null, affiliateCode: null, renovacao };

    // Carimbo já existe: nada a refazer.
    if (body._origemRenovacao && body._origemRenovacao.transactionId) {
        out.origem = body._origemRenovacao.transactionId;
        out.affiliateCode = body._origemRenovacao.affiliateCode || null;
        return out;
    }

    // Só renovação e só quando ela veio sem código de afiliado — venda nova e
    // upsell 1-clique já trazem o commission e não devem ser tocados.
    const temCodigo = !!d.affiliateCode || (Array.isArray(body.commission) && body.commission.length > 0);
    if (!renovacao || temCodigo) return out;

    const oid = originOrderId(body);
    // Dicas para a busca em cascata: o subscriptionId da própria renovação (o
    // vínculo mais forte depois do orderId) e o e-mail/produto do comprador.
    const orig = await buscarOrigem(pool, oid, {
        subscriptionId: (d.conversionData && d.conversionData.subscriptionRenewal && d.conversionData.subscriptionRenewal.subscriptionId) || d.subscriptionId || null,
        email: email || (body.customer && body.customer.email) || null,
        product: product || (body.product && body.product.name) || null,
        antesDe,
    });
    if (!orig) {
        console.log(`🔗 Renovação ${transactionId || '?'}: origem ${oid || '?'} não localizada`);
        return out;
    }

    const raw = orig.raw_data || {};
    const origData = payloadData(raw) || {};
    const origCv = origData.conversionData || {};
    const codigo = affiliateCodeOf(raw);
    const origMeta = raw.metadata || {};
    // O sinal pago de venda antiga NÃO está no metadata: fica no conversionData
    // (fbc/fbclid/utm_source do checkout). Ler só o metadata marcava como
    // orgânica uma renovação de tráfego pago legítimo.
    const sinal = {
        atk: origMeta.atk || origCv.atk || null,
        fbc: origMeta._fbc || origMeta.fbc || origCv._fbc || origCv.fbc || origCv.zs_fbc || null,
        fbp: origMeta._fbp || origMeta.fbp || origCv._fbp || origCv.fbp || origCv.zs_fbp || null,
        fbclid: origMeta.fbclid || origCv.fbclid || null,
        utm_source: origMeta.utm_source || origCv.utm_source || null,
    };

    // Carimbo: é dele que o catch-up do CAPI lê (a renovação fica com metadata
    // null, e o gate precisa do sinal pago UPSTREAM, não dele aqui).
    body._origemRenovacao = {
        transactionId: orig.transaction_id,
        affiliateCode: codigo,
        ...sinal,
        // visitor_id da origem: o catch-up usa para achar o host/page_url e mandar
        // o Purchase no pixel do domínio em que o anúncio pousou.
        vid: origCv.vid || origCv.sck || null,
    };

    // commission no formato que o resto do código já lê (pixel por afiliado e
    // placar). Vem da origem quando existe; senão é sintetizado do affiliateCode
    // com a comissão proporcional da origem.
    const comissao = comissaoDaOrigem(raw, d.totalAmount);
    if (Array.isArray(raw.commission) && raw.commission.length > 0) {
        body.commission = raw.commission.map((c) => (c && c.commission_amount ? c : { ...c, commission_amount: comissao })).map((c) => c || null);
    } else if (codigo) {
        body.commission = [{
            affiliation_code: codigo,
            affiliation_type_enum: '5',
            affiliation_type_enum_key: 'affiliate',
            commission_amount: comissao,
        }];
    }
    // O placar lê `affiliateCommission` do próprio payload antes do commission:
    // a renovação não traz, então propaga o valor da origem.
    if (comissao != null && !d.affiliateCommission) d.affiliateCommission = comissao;
    if (!d.affiliateCode && codigo) d.affiliateCode = codigo;
    if (!d.affiliateId && origData.affiliateId) d.affiliateId = origData.affiliateId;

    // Metadata da renovação vem toda null: repõe da origem para UTMs/idioma/
    // página baterem com o clique que realmente pagou a assinatura.
    if (!body.metadata) body.metadata = {};
    const md = body.metadata;
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'src', 'sck', 'fbclid', 'gclid']) {
        if (!md[k] && origMeta[k]) md[k] = origMeta[k];
    }
    if (!md._fbc && !md.fbc && origMeta._fbc) md._fbc = origMeta._fbc;
    if (!md._fbp && !md.fbp && origMeta._fbp) md._fbp = origMeta._fbp;

    // conversionData também volta vazia; sem isso o idioma cai em 'en' e o
    // event_source_url do Purchase vira a raiz do produtor em vez do funil.
    const cv = d.conversionData || {};
    for (const k of ['fbc', 'fbclid', 'sck', 'vid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'name', 'insta_user', 'countryCode']) {
        if (!cv[k] && origData.conversionData && origData.conversionData[k]) {
            cv[k] = origData.conversionData[k];
        }
    }
    if (!cv.name && origData.conversionData && origData.conversionData.name) {
        cv.name = origData.conversionData.name;
    }

    out.origem = orig.transaction_id;
    out.affiliateCode = codigo;
    console.log(`🔗 Renovação ${transactionId || '?'} ligada à origem ${orig.transaction_id}${codigo ? ' (afiliado ' + codigo + ')' : ''}`);
    return out;
}

/**
 * Ressincroniza o gate de uma renovação gravada ANTES desta correção (as que
 * ficaram com log de skip). Se a origem tem sinal pago de Meta, o log de skip é
 * apagado e o catch-up reenvia o Purchase no pixel certo.
 */
async function liberarSeForRenovacaoPaga(pool, transactionId) {
    try {
        const r = await pool.query(
            `SELECT t.raw_data, l.pixel_name
               FROM transactions t
               LEFT JOIN capi_purchase_logs l ON l.transaction_id = t.transaction_id
              WHERE t.transaction_id = $1`,
            [transactionId]
        );
        const tx = r.rows[0];
        if (!tx || !tx.pixel_name || !/^SKIPPED_/.test(tx.pixel_name)) return false;
        const raw = tx.raw_data || {};
        const stamp = raw._origemRenovacao;
        if (!stamp || !hasPaidSignal(stamp)) return false;
        await pool.query('DELETE FROM capi_purchase_logs WHERE transaction_id = $1', [transactionId]);
        console.log(`♻️ Renovação ${transactionId}: skip removido, Purchase será reenviado`);
        return true;
    } catch (e) {
        console.error('renovacao-origem: liberar:', e.message);
        return false;
    }
}

/** Mesma régua de hasPaidMetaSignal (lib/meta-attribution), sobre o carimbo. */
function hasPaidSignal({ fbc, fbclid, utm_source, atk } = {}) {
    const { hasPaidMetaSignal } = require('./meta-attribution');
    return hasPaidMetaSignal({ fbc, fbclid, utmSource: utm_source, atk });
}

module.exports = {
    isRenewal,
    originOrderId,
    familiaDoProduto,
    buscarOrigem,
    ligarOrigem,
    liberarSeForRenovacaoPaga,
    backfill,
};

/**
 * Conserta as renovações gravadas ANTES desta correção: carimba o
 * _origemRenovacao no raw_data (o que faltava) e apaga o log de skip para o
 * catch-up reenviar. Só mexe em renovação SEM commission; erro em uma não para
 * as outras.
 */
async function backfill(pool, { dias = 7, aplicar = false, recarimbar = false } = {}) {
    // `recarimbar` refaz o carimbo de quem já tem (para quando a leitura da
    // origem melhora, como a do sinal pago no conversionData).
    const r = await pool.query(
        `SELECT transaction_id, email, product, created_at, raw_data
           FROM transactions
          WHERE created_at > NOW() - ($1 || ' days')::interval
            AND raw_data->'_paggins'->'data'->'conversionData' ? 'subscriptionRenewal'
            AND ($2 OR COALESCE(raw_data->'_origemRenovacao'->>'transactionId', '') = '')
            AND ($2 OR jsonb_array_length(COALESCE(raw_data->'commission','[]'::jsonb)) = 0)
          ORDER BY created_at DESC`,
        [String(Math.max(1, Number(dias) || 7)), !!recarimbar]
    );

    const res = { analisadas: r.rows.length, ligadas: 0, semOrigem: 0, semSinal: 0, liberadas: 0, aplicar };
    const liberar = [];

    for (const row of r.rows) {
        // Mesmas dicas do handler ao vivo: o carimbo tem que sair igual nos dois
        // caminhos, senão o backfill continua deixando sem origem o que o webhook
        // já resolve.
        const rd = payloadData(row.raw_data) || {};
        const renov = (rd.conversionData && rd.conversionData.subscriptionRenewal) || {};
        const orig = await buscarOrigem(pool, originOrderId(row.raw_data), {
            subscriptionId: renov.subscriptionId || rd.subscriptionId || null,
            email: row.email || null,
            product: row.product || null,
            antesDe: row.created_at || null,
        });
        if (!orig) { res.semOrigem++; continue; }
        const raw = orig.raw_data || {};
        const origData = payloadData(raw) || {};
        const origCv = origData.conversionData || {};
        const codigo = affiliateCodeOf(raw);
        // O sinal vem de sinalDe (metadata E conversionData): a venda antiga
        // guarda o clique no conversionData, então ler só o metadata repetia o
        // bug que fazia toda renovação cair em "sem sinal".
        const stamp = {
            transactionId: orig.transaction_id,
            affiliateCode: codigo,
            ...sinalDe(raw),
            vid: origCv.vid || origCv.sck || null,
        };
        if (!hasPaidSignal(stamp)) res.semSinal++;
        const comissao = comissaoDaOrigem(raw, row.raw_data && payloadData(row.raw_data) && payloadData(row.raw_data).totalAmount);
        const comm = (Array.isArray(raw.commission) && raw.commission.length)
            ? raw.commission
            : (codigo ? [{ affiliation_code: codigo, affiliation_type_enum: '5', affiliation_type_enum_key: 'affiliate', commission_amount: comissao }] : []);

        if (aplicar) {
            await pool.query(
                `UPDATE transactions
                    SET raw_data = jsonb_set(
                            jsonb_set(raw_data, '{_origemRenovacao}', $2::jsonb, true),
                            '{commission}', $3::jsonb, true)
                  WHERE transaction_id = $1`,
                [row.transaction_id, JSON.stringify(stamp), JSON.stringify(comm)]
            );
            // affiliateCommission também vai pro payload: o placar lê ele antes do
            // commission, e a renovação chega com null (comissão zerada no relatório).
            const renovData = payloadData(row.raw_data) || {};
            if (comissao != null && !renovData.affiliateCommission) {
                await pool.query(
                    `UPDATE transactions
                        SET raw_data = jsonb_set(raw_data, '{_paggins,data,affiliateCommission}', $2::jsonb, true)
                      WHERE transaction_id = $1`,
                    [row.transaction_id, JSON.stringify(comissao)]
                );
            }
        }
        res.ligadas++;
        if (hasPaidSignal(stamp)) liberar.push(row.transaction_id);
    }

    for (const id of liberar) {
        if (!aplicar) { res.liberadas++; continue; }
        if (await liberarSeForRenovacaoPaga(pool, id)) res.liberadas++;
    }
    return res;
}

