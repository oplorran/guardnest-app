'use strict';
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.ac.local') });
const BASE = process.env.AC_API_URL, KEY = process.env.AC_API_KEY;
async function ac(action, params = {}) {
    const u = new URL(BASE.replace(/\/+$/, '') + '/admin/api.php');
    u.searchParams.set('api_action', action); u.searchParams.set('api_key', KEY);
    u.searchParams.set('api_output', 'json');
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    return (await fetch(u, { signal: AbortSignal.timeout(25000) })).json();
}
(async () => {
    const m = await ac('message_view', { id: 263 });
    console.log('\n— campos da mensagem 263:');
    for (const [k, v] of Object.entries(m)) {
        if (k === 'html' || k === 'message' || k === 'text') { console.log('   ' + k + ': (' + String(v).length + ' bytes)'); continue; }
        console.log('   ' + k + ': ' + JSON.stringify(v).slice(0, 160));
    }
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
