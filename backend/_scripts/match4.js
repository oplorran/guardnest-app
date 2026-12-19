require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
    const emails = ['taitknoowsbest@gmail.com', 'jamcooooxjr@bellsouth.net', 'texasboyy198831@yahoo.com', 'curtishiiill7819@gmail.com'];
    const { rows } = await pool.query(`
        SELECT email, lead_found, match_method, has_ip, has_user_agent, has_fbc, has_fbp,
               created_at, transaction_id
          FROM capi_purchase_logs
         WHERE transaction_id IN ('PP_PG_63683','PP_PG_63701','PP_PG_63705','PP_PG_63730')
         ORDER BY created_at`);
    console.log('--- o que foi enviado no corpo do evento ---');
    rows.forEach(r => console.log(r.transaction_id, '| lead=' + r.lead_found, '| match=' + r.match_method,
        '| ip=' + r.has_ip, '| ua=' + r.has_user_agent, '| fbc=' + r.has_fbc, '| fbp=' + r.has_fbp));

    const { rows: l } = await pool.query(`
        SELECT email, COUNT(*) n, MAX(created_at) u FROM leads
         WHERE LOWER(email) = ANY($1) GROUP BY 1`, [emails.map(e => e.toLowerCase())]);
    console.log('\n--- lead existe na base? ---');
    l.forEach(r => console.log(r.email, '| n=' + r.n, '| ultimo=' + r.u.toISOString().slice(0, 16)));
    if (!l.length) console.log('NENHUM lead encontrado para os 4 compradores');
    await pool.end();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
