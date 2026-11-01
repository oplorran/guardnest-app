'use strict';
// Puxa as credenciais do AC direto do Render e grava num .env.local temporário
// pro script de exportação usar. Não imprime a chave.
const KEY = process.env.RENDER_API_KEY;
const SVC = 'srv-da8u8dlg1s2s738jp2v0'; // zapspy-funnel
(async () => {
    const r = await fetch(`https://api.render.com/v1/services/${SVC}/env-vars?limit=100`,
        { headers: { Authorization: `Bearer ${KEY}`, Accept: 'application/json' } });
    if (!r.ok) throw new Error('render HTTP ' + r.status);
    const j = await r.json();
    const m = new Map(j.map((x) => [(x.envVar || x).key, (x.envVar || x).value]));
    const alvo = ['AC_API_URL', 'AC_API_KEY', 'ACTIVECAMPAIGN_URL', 'ACTIVECAMPAIGN_API_KEY',
        'AWS_ACCESS_KEY_ID', 'SES_FROM', 'RESEND_API_KEY', 'RESEND_FROM'];
    const linhas = [];
    for (const k of alvo) {
        if (!m.has(k)) { console.log('   ' + k.padEnd(26) + 'NAO DEFINIDA'); continue; }
        console.log('   ' + k.padEnd(26) + 'definida (' + String(m.get(k)).length + ' chars)');
        linhas.push(k + '=' + m.get(k));
    }
    require('fs').writeFileSync('C:/dev/zapspy-funnel/backend/.env.ac.local', linhas.join('\n') + '\n');
    console.log('\n   credenciais gravadas em backend/.env.ac.local (apagar depois)');
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
