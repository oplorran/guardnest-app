'use strict';
// READ-ONLY. Cobertura do MillionVerifier: quanto da base ja foi validado,
// quanto e enviavel, e quanto ficaria de fora numa importacao pro Resend.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('colunas de email_validation');
    const c = await q(`SELECT column_name FROM information_schema.columns
                        WHERE table_name='email_validation' ORDER BY ordinal_position`);
    console.log('   ' + (c.map(x => x.column_name).join(', ') || '(tabela não existe)'));

    t('RESULTADO da validação (o que o Million devolveu)');
    for (const r of await q(`SELECT coalesce(status,'(sem status)') resultado,
                                    coalesce(sub_status,'-') sub, sendable, coalesce(provider,'-') prov,
                                    count(*)::int n FROM email_validation
                              GROUP BY 1,2,3,4 ORDER BY 5 DESC LIMIT 15`))
        console.log('   ' + String(r.resultado).padEnd(16) + String(r.sub).padEnd(16) +
            'enviável=' + String(r.sendable).padEnd(7) + String(r.prov).padEnd(10) + String(r.n).padStart(8));

    t('COBERTURA sobre a base utilizável');
    const a = await q(`
        WITH base AS (
            SELECT DISTINCT lower(l.email) email FROM leads l
             WHERE coalesce(l.status,'') <> 'converted' AND l.email IS NOT NULL AND l.email <> ''
               AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email = lower(l.email))
        )
        SELECT count(*)::int base,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation v WHERE v.email=b.email))::int validados,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation v
                    WHERE v.email=b.email AND v.sendable=true))::int enviaveis
          FROM base b`);
    const x = a[0];
    console.log('   base utilizável:               ' + x.base);
    console.log('   já passaram pelo Million:      ' + x.validados +
        '  (' + (100 * x.validados / Math.max(x.base, 1)).toFixed(1) + '%)');
    console.log('   aprovados como enviáveis:      ' + x.enviaveis +
        '  (' + (100 * x.enviaveis / Math.max(x.base, 1)).toFixed(1) + '%)');
    console.log('   NUNCA validados:               ' + (x.base - x.validados));

    t('a base TOTAL, por idioma e produto (pro que você perguntou antes)');
    for (const r of await q(`
        SELECT coalesce(nullif(funnel_language,''),'?') idioma,
               count(*)::int total,
               count(*) FILTER (WHERE status='converted')::int compradores,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_validation v
                    WHERE v.email=lower(leads.email) AND v.sendable=true))::int enviaveis
          FROM leads GROUP BY 1 ORDER BY 2 DESC`))
        console.log('   ' + r.idioma.padEnd(6) + 'total=' + String(r.total).padStart(7) +
            '   compradores=' + String(r.compradores).padStart(5) +
            '   enviáveis=' + String(r.enviaveis).padStart(7));
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
