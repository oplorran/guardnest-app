/**
 * Só leitura: o e-mail de acesso está CHEGANDO depois da virada pro AC?
 *
 * Por que existe: com o Resend, um único caminho cobria todo funil e idioma. No
 * AC o envio depende de existir uma campanha provisionada por combo
 * (funnel:lang) em `ac_delivery_assets` — sem ela, `sendViaAc` devolve
 * `no_campaign_asset` e o comprador fica sem acesso, em silêncio, porque o
 * disparo é non-blocking no postback.
 *
 * Mede três coisas, na ordem que o comprador vive:
 *   1. recebeu    → tem registro em ac_delivery_sent
 *   2. abriu      → tem abertura registrada (prova que caiu na inbox, não no spam)
 *   3. acessou    → criou conta no console
 *
 * Uso: node _scripts/_acesso-conferencia.js         (padrão: 72h)
 *      HORAS=24 node _scripts/_acesso-conferencia.js
 */
const { Client } = require('pg');

const db = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
});

const HORAS = parseInt(process.env.HORAS || '72', 10);

// Combos que o backend entrega E que têm tráfego hoje. tinder está em
// BACKEND_DELIVERY mas não vende ainda, então não conta como furo.
const COMBOS = [
    'spy:en', 'spy:es', 'spy:fr', 'spy:de', 'spy:pt', 'spy:it',
    'gram:en', 'gram:es', 'gram:fr', 'gram:it', 'gram:de', 'gram:pt',
];

// Só produto de ENTRADA gera e-mail de acesso (upsell e crédito não).
// Lista fechada, igual ao delivery-watchdog: produto novo desconhecido fica de
// fora e aparece no relatório, em vez de virar envio errado.
const FRONT = new Map([
    ['zapspy.ai', 'spy'],
    ['x ai monitor', 'spy'],
    ['gram detect', 'gram'],
    ['tinder detect', 'tinder'],
]);

function funilDoProduto(nome) {
    return FRONT.get(String(nome || '').trim().toLowerCase()) || null;
}

function tabela(linhas) {
    if (!linhas.length) return '    (vazio)';
    const cols = Object.keys(linhas[0]);
    const larg = cols.map((c) => Math.max(c.length, ...linhas.map((l) => String(l[c] ?? '').length)));
    const fmt = (vals) => '    ' + vals.map((v, i) => String(v ?? '').padEnd(larg[i])).join('  ');
    return [fmt(cols), fmt(larg.map((w) => '-'.repeat(w))), ...linhas.map((l) => fmt(cols.map((c) => l[c])))].join('\n');
}

async function main() {
    await db.connect();

    console.log(`\n=== 1. CAMPANHAS PROVISIONADAS (o que o AC consegue entregar) ===\n`);
    const assets = await db.query(
        `SELECT funnel, lang, campaign_id, list_id, created_at
           FROM ac_delivery_assets ORDER BY funnel, lang`
    );
    const temAsset = new Set(assets.rows.filter((r) => r.campaign_id).map((r) => `${r.funnel}:${r.lang}`));
    console.log(tabela(assets.rows.map((r) => ({
        combo: `${r.funnel}:${r.lang}`,
        campanha: r.campaign_id ?? '- SEM CAMPANHA -',
        lista: r.list_id ?? '-',
        criada: r.created_at ? new Date(r.created_at).toISOString().slice(0, 16).replace('T', ' ') : '-',
    }))));

    const descobertos = COMBOS.filter((c) => !temAsset.has(c));
    if (descobertos.length) {
        console.log(`\n  !! ${descobertos.length} combo(s) que o backend tenta entregar e NAO tem campanha:`);
        console.log(`     ${descobertos.join(', ')}`);
        console.log(`     Comprador desses combos recebe 'no_campaign_asset' e fica SEM ACESSO.`);
    } else {
        console.log(`\n  OK: todos os ${COMBOS.length} combos do backend tem campanha.`);
    }

    console.log(`\n\n=== 2. COMPRAS DE ENTRADA nas ultimas ${HORAS}h: recebeu o acesso? ===\n`);
    const compras = await db.query(
        `SELECT LOWER(t.email) AS email, t.product AS product_name, t.created_at,
                LOWER(COALESCE(NULLIF(t.funnel_language, ''), l.funnel_language, 'en')) AS lang,
                d.sent_at, d.campaign_id
           FROM transactions t
           LEFT JOIN leads l ON LOWER(l.email) = LOWER(t.email)
           LEFT JOIN ac_delivery_sent d ON LOWER(d.email) = LOWER(t.email)
          WHERE t.status = 'approved'
            AND t.created_at > NOW() - ($1 || ' hours')::interval
            AND t.email IS NOT NULL AND t.email <> ''
          ORDER BY t.created_at DESC`,
        [String(HORAS)]
    );

    const front = [];
    const vistos = new Set();
    for (const r of compras.rows) {
        const funil = funilDoProduto(r.product_name);
        if (!funil) continue;
        const chave = `${r.email}|${funil}`;
        if (vistos.has(chave)) continue;
        vistos.add(chave);
        front.push({ ...r, funil });
    }

    if (!front.length) {
        console.log(`    Nenhuma compra de produto de entrada nas ultimas ${HORAS}h.`);
    } else {
        const recebeu = front.filter((r) => r.sent_at);
        const nao = front.filter((r) => !r.sent_at);
        console.log(`    compras de entrada:  ${front.length}`);
        console.log(`    com acesso enviado:  ${recebeu.length}  (${(recebeu.length / front.length * 100).toFixed(1)}%)`);
        console.log(`    SEM acesso enviado:  ${nao.length}`);

        if (nao.length) {
            console.log(`\n  !! Compradores sem registro de envio:\n`);
            console.log(tabela(nao.map((r) => ({
                email: r.email,
                produto: r.product_name,
                combo: `${r.funil}:${r.lang}`,
                comprou: new Date(r.created_at).toISOString().slice(0, 16).replace('T', ' '),
                motivo: temAsset.has(`${r.funil}:${r.lang}`) ? 'tem campanha (falha de envio?)' : 'SEM CAMPANHA',
            }))));
        }

        console.log(`\n  Por combo:\n`);
        const porCombo = {};
        for (const r of front) {
            const k = `${r.funil}:${r.lang}`;
            porCombo[k] = porCombo[k] || { combo: k, compras: 0, enviados: 0 };
            porCombo[k].compras++;
            if (r.sent_at) porCombo[k].enviados++;
        }
        console.log(tabela(Object.values(porCombo)
            .sort((a, b) => b.compras - a.compras)
            .map((c) => ({ ...c, falta: c.compras - c.enviados, campanha: temAsset.has(c.combo) ? 'sim' : 'NAO' }))));
    }

    // Comparar o mesmo passo (enviado -> abriu) nos dois provedores diz se a
    // troca custou entregabilidade. `campaign_id IS NULL` marca envio por
    // Resend/Postmark; com id, saiu pelo AC.
    console.log(`\n\n=== 3. AC x RESEND no e-mail de acesso (abertura como prova de inbox) ===\n`);
    try {
        const cmp = await db.query(
            `WITH env AS (
               SELECT LOWER(d.email) AS email, MIN(d.sent_at) AS sent_at,
                      CASE WHEN MIN(d.campaign_id) IS NULL THEN 'resend/postmark' ELSE 'activecampaign' END AS via
                 FROM ac_delivery_sent d
                WHERE d.sent_at > NOW() - INTERVAL '30 days'
                GROUP BY LOWER(d.email)
             ), aberturas AS (
               SELECT DISTINCT LOWER(t.email) AS email
                 FROM email_tracking t
                 JOIN email_tracking_events e ON e.track_id = t.track_id
                WHERE e.event_type IN ('open', 'opened')
                  AND e.created_at > NOW() - INTERVAL '30 days'
             )
             SELECT env.via, COUNT(*) AS enviados,
                    COUNT(a.email) AS abriram
               FROM env LEFT JOIN aberturas a ON a.email = env.email
              GROUP BY env.via ORDER BY enviados DESC`
        );
        console.log(tabela(cmp.rows.map((r) => ({
            via: r.via,
            enviados: r.enviados,
            abriram: r.abriram,
            'abertura%': r.enviados > 0 ? (r.abriram / r.enviados * 100).toFixed(1) : '-',
        }))));
    } catch (e) {
        console.log(`    (nao deu pra medir: ${e.message})`);
    }

    console.log(`\n\n=== 4. CHEGOU A ACESSAR o console? (ultimos 7 dias) ===\n`);
    try {
        const acesso = await db.query(
            `WITH env AS (
               SELECT LOWER(email) AS email, MIN(sent_at) AS sent_at,
                      CASE WHEN MIN(campaign_id) IS NULL THEN 'resend/postmark' ELSE 'activecampaign' END AS via
                 FROM ac_delivery_sent
                WHERE sent_at > NOW() - INTERVAL '7 days'
                GROUP BY LOWER(email)
             )
             SELECT env.via, COUNT(*) AS receberam,
                    COUNT(u.email) AS criaram_conta
               FROM env
               LEFT JOIN zapspy_users u ON LOWER(u.email) = env.email
              GROUP BY env.via ORDER BY receberam DESC`
        );
        console.log(tabela(acesso.rows.map((r) => ({
            via: r.via,
            receberam: r.receberam,
            criaram_conta: r.criaram_conta,
            'conta%': r.receberam > 0 ? (r.criaram_conta / r.receberam * 100).toFixed(1) : '-',
        }))));
    } catch (e) {
        console.log(`    (nao deu pra medir: ${e.message})`);
    }

    console.log('');
    await db.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
