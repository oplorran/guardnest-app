require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const capi = require('../src/services/facebook-capi');
(async () => {
    await capi.sendMissingCAPIPurchases({ dias: 30 });
    console.log('catch-up 30d rodou');
    process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
