require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
(async () => {
    const urls = [
        'https://tryfidelo.pro/csc/api/checkout/gateway?funil=cashclub&idioma=en&slot=complete&aff=GABRIE9726',
        'https://tryfidelo.pro/csc/api/checkout/gateway?funil=cashclub&idioma=en&slot=complete',
        'https://tryfidelo.pro/csc/api/checkout/gateway?funil=cashclub&idioma=en&slot=complete&aff=PPA269KQ',
    ];
    for (const u of urls) {
        try {
            const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
            console.log('\n', r.status, u);
            console.log('   ', (await r.text()).slice(0, 400));
        } catch (e) { console.log('\n ERR', u, e.message); }
    }
})();
