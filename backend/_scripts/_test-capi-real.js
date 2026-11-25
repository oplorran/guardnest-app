const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const https = require('https');

const PIXEL = '1134490595915371';
const TOKEN = process.env.INSTA_PIXEL_TOKEN_EN;

// Teste SEM test_event_code (igual produção)
const payload = JSON.stringify({
    data: [{
        event_name: 'PageView',
        event_time: Math.floor(Date.now() / 1000),
        event_id: 'real_test_' + Date.now(),
        action_source: 'website',
        event_source_url: 'https://guardnest.pro/whatsapp/en/phone.html',
        user_data: {
            client_ip_address: '5.181.27.248',
            client_user_agent: 'Mozilla/5.0 (Linux; arm_64; Android 16; LNA-NX1) AppleWebKit/537.36'
        }
    }]
});

const req = https.request({
    hostname: 'graph.facebook.com',
    path: `/v21.0/${PIXEL}/events?access_token=${TOKEN}`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
}, (res) => {
    let body = '';
    res.on('data', d => body += d);
    res.on('end', () => {
        console.log('HTTP:', res.statusCode);
        const j = JSON.parse(body);
        console.log(JSON.stringify(j, null, 2));
        console.log('\nevents_received:', j.events_received);

        // Agora testa com o token ANTIGO para comparar
        const OLD_TOKEN = process.env.INSTA_PIXEL_TOKEN_DE; // token antigo compartilhado
        const OLD_PIXEL = '1419946402834818';
        const payload2 = JSON.stringify({
            data: [{
                event_name: 'PageView',
                event_time: Math.floor(Date.now() / 1000),
                event_id: 'old_test_' + Date.now(),
                action_source: 'website',
                event_source_url: 'https://guardnest.pro/whatsapp/en/phone.html',
                user_data: {
                    client_ip_address: '5.181.27.248',
                    client_user_agent: 'Mozilla/5.0 Test'
                }
            }]
        });
        console.log('\n--- Teste com pixel ANTIGO (1419946402834818) + token antigo ---');
        const req2 = https.request({
            hostname: 'graph.facebook.com',
            path: `/v21.0/${OLD_PIXEL}/events?access_token=${OLD_TOKEN}`,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload2) }
        }, (res2) => {
            let b2 = '';
            res2.on('data', d => b2 += d);
            res2.on('end', () => {
                console.log('HTTP:', res2.statusCode);
                const j2 = JSON.parse(b2);
                console.log(JSON.stringify(j2, null, 2));
                console.log('events_received:', j2.events_received);
                process.exit(0);
            });
        });
        req2.write(payload2);
        req2.end();
    });
});
req.on('error', e => { console.log('ERR', e.message); process.exit(1); });
req.write(payload);
req.end();
