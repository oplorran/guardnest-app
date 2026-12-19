'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env') });
const pool = require('../src/database');
(async () => {
  for (const t of ['afiliado_dominio', 'capi_event_logs', 'capi_purchase_logs', 'leads']) {
    const c = await pool.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name=$1 ORDER BY ordinal_position`,
      [t]
    );
    console.log(`${t}: ${c.rows.map(r => r.column_name).join(', ')}`);
  }
  pool.end();
})();
