require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
(async () => {
    const urls = [
        'https://tryfidelo.pro/csc/api/checkout/gateway?funil=csc&idioma=en&slot=complete&aff=GABRIE9726',
        'https://infidelit.com/csc/api/checkout/gateway?funil=csc&idioma=en&slot=complete&aff=GABRIE9726',
        'https://tryfidelo.pro/api/checkout/gateway?funil=csc&idioma=en&slot=complete&aff=GABRIE9726',
    ];
    for (const u of urls) {
        try {
            const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
            const t = (await r.text()).slice(0, 300);
            console.log('\n', r.status, u, '\n   ', t.replace(/\s+/g, ' '));
        } catch (e) { console.log('\n ERR', u, e.message); }
    }
})();
