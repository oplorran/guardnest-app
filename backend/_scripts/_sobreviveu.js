'use strict';
// READ-ONLY. Quais tabelas mantiveram historico anterior a 28/ago (migracao pra
// Render)? Isso decide como reconstruir a memoria de quem ja recebeu e-mail.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message || e.code }]; } };
const t = (s) => console.log('\n' + '='.repeat(78) + '\n ' + s + '\n' + '='.repeat(78));

const ALVOS = ['email_dispatch_log', 'email_tracking', 'email_tracking_events', 'postback_logs',
    'transactions', 'leads', 'insta_stalker_leads', 'resend_events', 'resend_suppressions',
    'email_validation', 'blast_assets', 'blast_assets_app', 'global_blocks', 'zapspy_recharges'];

(async () => {
    t('HISTORICO por tabela — o que veio junto na migracao?');
    console.log('   ' + 'tabela'.padEnd(24) + 'linhas'.padStart(10) + '   mais antigo   mais recente\n');
    for (const tab of ALVOS) {
        const col = (await q(`
            SELECT column_name FROM information_schema.columns
             WHERE table_name=$1 AND column_name IN ('created_at','sent_at','dispatched_at')
             ORDER BY CASE column_name WHEN 'created_at' THEN 1 WHEN 'sent_at' THEN 2 ELSE 3 END LIMIT 1`, [tab]));
        if (!col.length || col[0].ERRO) { console.log('   ' + tab.padEnd(24) + '  (nao existe / sem coluna de data)'); continue; }
        const c = col[0].column_name;
        const r = await q(`SELECT count(*)::bigint n, min(${c})::date a, max(${c})::date b FROM ${tab}`);
        if (r[0].ERRO) { console.log('   ' + tab.padEnd(24) + '  ERRO ' + r[0].ERRO); continue; }
        const antigo = r[0].a ? String(r[0].a).slice(0, 10) : '-';
        const marca = (antigo >= '2026-08-27') ? '   <<< PERDEU HISTORICO' : '';
        console.log('   ' + tab.padEnd(24) + String(r[0].n).padStart(10) + '   ' + antigo + '    ' +
            (r[0].b ? String(r[0].b).slice(0, 10) : '-') + marca);
    }

    t('A tabela de assets do blast guarda os ids das campanhas no AC?');
    const a = await q(`SELECT * FROM blast_assets LIMIT 5`);
    if (a[0] && a[0].ERRO) console.log('   ' + a[0].ERRO);
    else a.forEach(x => console.log('   ' + JSON.stringify(x).slice(0, 260)));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
