require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const capi = require('../src/services/facebook-capi');
(async () => {
    await capi.sendMissingCAPIPurchases();
    console.log('catch-up rodou');
    process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
