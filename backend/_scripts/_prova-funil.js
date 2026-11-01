'use strict';
// Payload deliberadamente inerte: status 5 (rejeitado), sem code, e-mail .test.
// Mesmo se a validação falhasse, não grava venda nem dispara e-mail.
const F = 'https://api.zappdetect.com/api/postback/perfectpay';
const inerte = { sale_status_enum: 5, sale_status_detail: 'rejected',
    customer: { email: 'ninguem@exemplo-invalido.test' } };

(async () => {
    for (const [nome, body] of [
        ['SEM campo token          ', inerte],
        ['com token ERRADO         ', { ...inerte, token: 'token-falso-de-teste' }],
    ]) {
        const r = await fetch(F, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
        }).catch((e) => ({ status: 'ERRO', text: async () => e.message }));
        const t = (await r.text().catch(() => '')).slice(0, 90).replace(/\s+/g, ' ');
        console.log('   ' + (r.status === 403 ? 'OK  ' : 'ATENCAO ') + String(r.status).padEnd(5) + nome + t);
    }
})();
