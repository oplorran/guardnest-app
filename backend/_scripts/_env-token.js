'use strict';
// Só presença e conferência — não imprime segredo.
const esperado = 'b91f5bcf20216bc5c35f336db79e8f6b'; // valor que a PerfectPay manda
const v = process.env.PERFECTPAY_WEBHOOK_TOKEN;
const c = process.env.CONSOLE_RECHARGE_WEBHOOK_TOKEN;
const u = process.env.CONSOLE_RECHARGE_WEBHOOK_URL;
console.log('\n— env local do funil');
console.log('   PERFECTPAY_WEBHOOK_TOKEN: ' + (v ? (v === esperado ? 'definido e BATE com o da PerfectPay' : 'definido mas DIFERENTE do que a PerfectPay manda') : 'NAO DEFINIDO'));
console.log('   CONSOLE_RECHARGE_WEBHOOK_TOKEN: ' + (c ? 'definido' : 'NAO DEFINIDO'));
console.log('   CONSOLE_RECHARGE_WEBHOOK_URL: ' + (u ? u : 'NAO DEFINIDO (ponte desligada)'));
