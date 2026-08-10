/**
 * CLI para o nudge de créditos (carrinho abandonado + saldo baixo) via AC.
 * Reaproveita o módulo admin-nudge-credits (mesma lógica do cron do funil), pra
 * criar assets / testar / rodar o primeiro lote SEM precisar de deploy ou JWT.
 *
 * Env (injetar via Railway):
 *   AC_API_URL, AC_API_KEY, DATABASE_URL, NODE_ENV=production (habilita SSL do pool)
 *
 * Uso (dentro de backend/):
 *   NODE_ENV=production node scripts/nudge-credits.js audience
 *   NODE_ENV=production node scripts/nudge-credits.js assets
 *   NODE_ENV=production node scripts/nudge-credits.js test you@mail.com abandoned_cart en 600
 *   NODE_ENV=production node scripts/nudge-credits.js run --batch 25            # dry-run
 *   NODE_ENV=production node scripts/nudge-credits.js run --batch 25 --confirm  # envia
 */

const mod = require('../src/routes/admin-nudge-credits');
const TYPES = ['abandoned_cart', 'low_balance'];
const LOCALES = ['pt', 'es', 'en', 'fr', 'it'];

(async () => {
    const [cmd, ...rest] = process.argv.slice(2);

    if (cmd === 'audience') {
        const carts = await mod.fetchCarts(100000);
        const low = await mod.fetchLow(100000);
        console.log(`Carrinho abandonado: ${carts.length} | Saldo baixo: ${low.length}`);
        return;
    }

    if (cmd === 'assets') {
        await mod.ensureField();
        for (const t of TYPES) for (const l of LOCALES) {
            const a = await mod.ensureAssets(t, l);
            console.log(`  ${t}/${l} -> campaign ${a.campaignId} (msg ${a.messageId}, list ${a.listId})`);
        }
        console.log('assets OK');
        return;
    }

    if (cmd === 'test') {
        const email = rest.find((x) => x.includes('@'));
        const type = rest.find((x) => TYPES.includes(x)) || 'abandoned_cart';
        const locale = rest.find((x) => LOCALES.includes(x)) || 'en';
        const amount = parseInt(rest.find((x) => /^\d+$/.test(x)) || '600', 10);
        if (!email) { console.error('uso: test <email> [type] [locale] [amount]'); process.exit(1); }
        console.log(`Teste -> ${email} | ${type}/${locale} | ${amount}`);
        await mod.sendNudge(email, amount, type, locale);
        console.log('teste enviado');
        return;
    }

    if (cmd === 'run') {
        const bIdx = rest.indexOf('--batch');
        const batch = bIdx >= 0 ? parseInt(rest[bIdx + 1], 10) : 25;
        const confirm = rest.includes('--confirm');
        const out = await mod.runNudgeBatch({ batch, dryRun: !confirm });
        console.log(JSON.stringify(out, null, 2));
        if (!confirm) console.log('DRY-RUN (nada enviado). Use --confirm para enviar.');
        return;
    }

    console.log('uso: audience | assets | test <email> [type] [locale] [amount] | run [--batch N] [--confirm]');
})()
    .then(() => process.exit(0))
    .catch((e) => { console.error('ERRO:', e.message); process.exit(1); });
