/**
 * Só leitura: confere se todo produto de crédito que a PerfectPay manda está
 * ancorado por CÓDIGO em `lib/credit-product.js`.
 *
 * Por que rodar: se um produto é reconhecido só pelo NOME, renomeá-lo na
 * PerfectPay muda o comportamento do backend em silêncio — foi assim que 498
 * vendas (US$ 22 mil) saíram do painel em 6 dias sem nenhum erro em log
 * (ver 20440136). Este script aponta esses casos antes de doerem.
 *
 * Uso: node _scripts/_credito-codigos.js
 */
const { Client } = require('pg');
const cp = require('../src/lib/credit-product');

const pool = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
});

const DIAS = parseInt(process.env.DIAS || '30', 10);

async function main() {
    await pool.connect();

    // postback_logs guarda os campos já parseados das vendas de crédito, e
    // transactions.raw_data guarda o postback cru de tudo. Os dois juntos cobrem
    // crédito reconhecido (que virou log) e crédito que talvez tenha escapado
    // (que virou venda de funil).
    const logs = await pool.query(
        `SELECT body FROM postback_logs
          WHERE content_type IN ('credit_recharge','credit_upsell')
            AND created_at > NOW() - INTERVAL '${DIAS} days'`,
    );
    const cruas = await pool.query(
        `SELECT product, raw_data FROM transactions
          WHERE raw_data IS NOT NULL AND raw_data::text <> '{}'
            AND created_at > NOW() - INTERVAL '${DIAS} days'`,
    );

    const vistos = new Map();
    const anota = (productName, productCode, planCode, planName) => {
        const chave = [productName, productCode, planCode].join('|');
        if (!vistos.has(chave)) {
            vistos.set(chave, { productName, productCode, planCode, planName, n: 0 });
        }
        vistos.get(chave).n++;
    };

    for (const r of logs.rows) {
        let j;
        try { j = typeof r.body === 'string' ? JSON.parse(r.body) : r.body; } catch (e) { continue; }
        anota(j.productName, j.productCode, j.planCode, j.planName);
    }
    for (const r of cruas.rows) {
        let j;
        try { j = typeof r.raw_data === 'string' ? JSON.parse(r.raw_data) : r.raw_data; } catch (e) { continue; }
        if (!j || !j.product) continue; // formato legado/backfill não tem código
        anota(j.product.name || r.product, j.product.code, j.plan && j.plan.code, j.plan && j.plan.name);
    }

    console.log(`${vistos.size} combinações de produto/plano vistas em ${DIAS} dias\n`);

    const soNome = [];
    const porCodigo = [];
    const naoCredito = [];
    for (const v of vistos.values()) {
        const c = cp.classifica({
            productName: v.productName,
            productCode: v.productCode,
            planCode: v.planCode,
            planName: v.planName,
        });
        if (!c.credito) naoCredito.push({ ...v, c });
        else if (c.porNome) soNome.push({ ...v, c });
        else porCodigo.push({ ...v, c });
    }

    console.log(`✅ ancorados por código: ${porCodigo.length}`);
    for (const x of porCodigo.sort((a, b) => b.n - a.n).slice(0, 20)) {
        console.log(`   ${String(x.productName).slice(0, 38).padEnd(40)}${String(x.productCode || '-').padEnd(12)}`
            + `${String(x.planCode || '-').padEnd(12)}${x.c.upsell ? 'upsell' : 'recarga'}  ${x.n}`);
    }

    if (soNome.length) {
        console.log(`\n⚠️  RECONHECIDOS SÓ PELO NOME: ${soNome.length} — renomear qualquer um destes muda o fluxo em silêncio`);
        const faltamProduto = new Set();
        const faltamPlano = new Set();
        for (const x of soNome.sort((a, b) => b.n - a.n)) {
            console.log(`   ${String(x.productName).slice(0, 38).padEnd(40)}${String(x.productCode || 'SEM CÓDIGO').padEnd(12)}`
                + `${String(x.planCode || 'SEM CÓDIGO').padEnd(12)}${x.n}`);
            if (x.productCode) faltamProduto.add(x.productCode);
            if (x.planCode) faltamPlano.add(x.planCode);
        }
        if (faltamProduto.size || faltamPlano.size) {
            console.log('\n   Cadastre em src/lib/credit-product.js:');
            if (faltamProduto.size) console.log(`     CREDIT_PRODUCT_CODES  += ${[...faltamProduto].join(', ')}`);
            if (faltamPlano.size) console.log(`     CREDIT_PLAN_CODES     += ${[...faltamPlano].join(', ')}`);
        }
    } else {
        console.log('\n✅ Nenhum produto de crédito depende do nome. É isto que a gente quer.');
    }

    // Contraprova: produto de funil não pode ser capturado como crédito.
    const capturado = naoCredito.length;
    console.log(`\n${capturado} combinações classificadas como NÃO-crédito (produtos de funil, correto).`);

    await pool.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
