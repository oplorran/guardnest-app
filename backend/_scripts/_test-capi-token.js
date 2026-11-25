const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const https = require('https');

const PIXEL = process.env.INSTA_PIXEL_ID_EN || '1134490595915371';
const TOKEN = process.env.INSTA_PIXEL_TOKEN_EN;

console.log('Pixel:', PIXEL);
console.log('Token (primeiros 20):', TOKEN ? TOKEN.substring(0, 20) + '...' : '(vazio)');

const payload = JSON.stringify({
    data: [{
        event_name: 'PageView',
        event_time: Math.floor(Date.now() / 1000),
        event_id: 'test_token_' + Date.now(),
        action_source: 'website',
        event_source_url: 'https://guardnest.pro/whatsapp/en/',
        user_data: {
            client_ip_address: '1.2.3.4',
            client_user_agent: 'Mozilla/5.0 Test'
        }
    }],
    test_event_code: 'TEST_TOKEN_CHECK'
});

const options = {
    hostname: 'graph.facebook.com',
    path: `/v21.0/${PIXEL}/events?access_token=${TOKEN}`,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
};

const req = https.request(options, (res) => {
    let body = '';
    res.on('data', d => body += d);
    res.on('end', () => {
        console.log('\nHTTP:', res.statusCode);
        try {
            const j = JSON.parse(body);
            console.log('Response:', JSON.stringify(j, null, 2));
            if (j.events_received !== undefined) {
                console.log('\n✅ events_received:', j.events_received);
            }
            if (j.error) {
                console.log('\n❌ ERRO:', j.error.message);
                console.log('   code:', j.error.code, '| subcode:', j.error.error_subcode);
            }
        } catch (_) {
            console.log('Raw:', body);
        }
        process.exit(0);
    });
});
req.on('error', e => { console.log('ERR', e.message); process.exit(1); });
req.write(payload);
req.end();
