require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
(async () => {
    const t = process.env.PERFECTPAY_API_TOKEN;
    const bases = [
        'https://app.perfectpay.com.br/api',
        'https://api.perfectpay.com.br',
        'https://app.perfectpay.com.br/api/v1',
    ];
    const eps = ['/v1/sales/get', '/sales/get'];
    for (const b of bases) {
        for (const e of eps) {
            try {
                const r = await fetch(b + e, {
                    method: 'POST',
                    headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', Accept: 'application/json' },
                    body: JSON.stringify({ start_date_sale: '2026-12-18', end_date_sale: '2026-12-18', sale_status: [2], page: 1, paginate: 5 }),
                    signal: AbortSignal.timeout(20000),
                });
                const txt = (await r.text()).slice(0, 160);
                console.log(b + e, '=>', r.status, txt.replace(/\s+/g, ' '));
            } catch (err) { console.log(b + e, '=> ERR', err.message); }
        }
    }
})();
