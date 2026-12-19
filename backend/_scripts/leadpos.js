require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const { rows } = await pool.query(`
        SELECT email, (ip_address IS NOT NULL) tem_ip, (user_agent IS NOT NULL) tem_ua,
               (fbc IS NOT NULL) tem_fbc, (fbp IS NOT NULL) tem_fbp, created_at
          FROM leads WHERE LOWER(email) IN ('taitknoowsbest@gmail.com','jamcooooxjr@bellsouth.net','texasboyy198831@yahoo.com','curtishiiill7819@gmail.com')`);
    rows.forEach(r => console.log(r.email, '| ip=' + r.tem_ip, '| ua=' + r.tem_ua, '| fbc=' + r.tem_fbc, '| fbp=' + r.tem_fbp, '|', r.created_at.toISOString().slice(0, 10)));
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
