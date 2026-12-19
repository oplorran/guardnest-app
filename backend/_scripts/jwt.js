require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const t = process.env.PERFECTPAY_API_TOKEN || '';
console.log('len:', t.length, '| prefixo:', t.slice(0, 12));
const p = t.split('.');
console.log('segmentos JWT:', p.length);
if (p.length === 3) {
    try {
        const j = JSON.parse(Buffer.from(p[1], 'base64').toString('utf8'));
        console.log('claims:', JSON.stringify(j));
        if (j.exp) console.log('exp:', new Date(j.exp * 1000).toISOString(), '| agora:', new Date().toISOString(),
            '| expirado?', j.exp * 1000 < Date.now());
    } catch (e) { console.log('payload nao decodifica:', e.message); }
}
