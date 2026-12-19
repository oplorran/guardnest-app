const https = require('https');

const URL = 'https://tryfidelo.pro/api/postback/perfectpay';

const casos = [
    ['token do teste da PerfectPay', '83f1010d63142e93207d446ba687b6a2', 200],
    ['token extra anterior', 'f46e4cee8bf3d2cb6d1f113d846aa4ec', 200],
    ['token da conta', 'b91f5bcf20216bc5c35f336db79e8f6b', 200],
    ['token invalido', 'nao-existe', 403],
    ['sem token', null, 403],
];

function req(body) {
    return new Promise((resolve) => {
        const data = JSON.stringify(body);
        const r = https.request(URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        }, (res) => {
            let out = '';
            res.on('data', (c) => (out += c));
            res.on('end', () => resolve({ status: res.statusCode, body: out.slice(0, 80) }));
        });
        r.on('error', (e) => resolve({ status: 'ERR', body: e.message }));
        r.write(data);
        r.end();
    });
}

(async () => {
    for (const [nome, token, esperado] of casos) {
        const body = { code: `PPCPMTESTE_LOG_${esperado}` };
        if (token) body.token = token;
        const r = await req(body);
        console.log(`${r.status === esperado ? 'OK  ' : 'FALHA'} ${nome} -> ${r.status} (esperado ${esperado}) ${r.body}`);
    }
})();
