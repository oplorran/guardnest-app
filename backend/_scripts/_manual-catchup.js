const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Redireciona console.log/error para capturar tudo
const origLog = console.log;
const origErr = console.error;

console.log = (...args) => { origLog('[LOG]', ...args); };
console.error = (...args) => { origErr('[ERR]', ...args); };

(async () => {
    try {
        console.log('Loading sendMissingCAPIPurchases...');
        const { sendMissingCAPIPurchases } = require('../src/services/facebook-capi');
        console.log('Loaded. Calling sendMissingCAPIPurchases()...');
        await sendMissingCAPIPurchases();
        console.log('Done! Check capi_purchase_logs for new entries.');
    } catch (e) {
        console.error('FATAL:', e.message);
        console.error(e.stack);
    }
    process.exit(0);
})();
