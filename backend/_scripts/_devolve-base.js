'use strict';
// Devolve a base bloqueada por engano pela nossa propria faxina.
// Criterio: bloqueio dentro de uma hora com >= 500 bloqueios (rajada = maquina).
// Exclui quem realmente deu bounce/spam. Guarda backup antes de apagar.
// Sem --aplicar, so mostra o que faria.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const APLICAR = process.argv.includes('--aplicar');

const ALVO = `
    reason = 'ac_unsubscribe'
    AND date_trunc('hour', created_at) IN (
        SELECT date_trunc('hour', created_at) FROM resend_suppressions
         WHERE reason='ac_unsubscribe' GROUP BY 1 HAVING count(*) >= 500)
    AND NOT EXISTS (
        SELECT 1 FROM resend_events e
         WHERE lower(e.raw->'data'->'to'->>0) = resend_suppressions.email
           AND e.event_type IN ('email.bounced','email.complained'))`;

(async () => {
    const antes = (await pool.query(`SELECT count(*)::int n FROM resend_suppressions`)).rows[0].n;
    const alvo = (await pool.query(`SELECT count(*)::int n FROM resend_suppressions WHERE ${ALVO}`)).rows[0].n;
    console.log('\n   bloqueios hoje:        ' + antes);
    console.log('   seriam devolvidos:     ' + alvo);
    console.log('   permaneceriam:         ' + (antes - alvo));

    if (!APLICAR) {
        console.log('\n   SIMULAÇÃO. Para aplicar: node _scripts/_devolve-base.js --aplicar\n');
        return pool.end();
    }

    // Backup primeiro — sem isso não há como desfazer.
    await pool.query(`CREATE TABLE IF NOT EXISTS resend_suppressions_devolvidos (
        email TEXT, reason TEXT, created_at TIMESTAMPTZ, devolvido_em TIMESTAMPTZ DEFAULT now())`);
    const bkp = await pool.query(`
        INSERT INTO resend_suppressions_devolvidos (email, reason, created_at)
        SELECT email, reason, created_at FROM resend_suppressions WHERE ${ALVO}`);
    console.log('\n   backup gravado: ' + bkp.rowCount + ' linhas em resend_suppressions_devolvidos');

    const del = await pool.query(`DELETE FROM resend_suppressions WHERE ${ALVO}`);
    console.log('   desbloqueados:  ' + del.rowCount);

    const depois = (await pool.query(`SELECT count(*)::int n FROM resend_suppressions`)).rows[0].n;
    console.log('   bloqueios agora: ' + depois);

    const elig = await pool.query(`
        SELECT count(*)::int n FROM leads l
         WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
           AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email = lower(l.email))`);
    console.log('\n   BASE UTILIZÁVEL AGORA: ' + elig[0].n + ' endereços');
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
