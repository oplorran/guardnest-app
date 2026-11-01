'use strict';
// Confere presença/valor do token de webhook nos dois serviços. Não imprime
// segredo: só diz se existe e se bate com o que a PerfectPay realmente manda.
const KEY = process.env.RENDER_API_KEY;
const ESPERADO = 'b91f5bcf20216bc5c35f336db79e8f6b';
const SVC = {
    'zapspy-funnel': 'srv-da8u8dlg1s2s738jp2v0',
    'zapspy-console': 'srv-da8vrc95efls73a7jvm0',
};
const ALVO = ['PERFECTPAY_WEBHOOK_TOKEN', 'CONSOLE_RECHARGE_WEBHOOK_TOKEN',
    'CONSOLE_RECHARGE_WEBHOOK_URL', 'MONITOR_TICK_TOKEN', 'CRON_TOKEN', 'LIA_ANALYZE_TOKEN'];

(async () => {
    for (const [nome, id] of Object.entries(SVC)) {
        const r = await fetch(`https://api.render.com/v1/services/${id}/env-vars?limit=100`,
            { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
        if (!r.ok) { console.log('\n--- ' + nome + ': HTTP ' + r.status); continue; }
        const j = await r.json();
        const mapa = new Map(j.map((x) => [(x.envVar || x).key, (x.envVar || x).value]));
        console.log('\n--- ' + nome + '  (' + mapa.size + ' variaveis)');
        for (const k of ALVO) {
            if (!mapa.has(k)) { console.log('   ' + k.padEnd(32) + 'NAO DEFINIDA'); continue; }
            const v = String(mapa.get(k) || '');
            const desc = k.endsWith('_URL') ? v
                : (v === ESPERADO ? 'definida e BATE com o token da PerfectPay'
                    : 'definida (' + v.length + ' chars, comeca com ' + v.slice(0, 4) + ')');
            console.log('   ' + k.padEnd(32) + desc);
        }
    }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
