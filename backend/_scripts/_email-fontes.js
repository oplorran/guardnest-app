'use strict';
// READ-ONLY. As esteiras do AC (checkout_abandon / sale_cancelled /
// funnel_abandon) vendiam ANTES do Railway cair (28/08)? E depois?
// Se caíram a zero exatamente ali, o link morto é a causa.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p) => (await pool.query(s, p)).rows;
const t = (s) => console.log('\n' + '─'.repeat(76) + '\n' + s + '\n' + '─'.repeat(76));

(async () => {
    t('1. TODAS AS FONTES DE VENDA (últimos 3 dias) — confere com o painel');
    const a = await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               coalesce(nullif(funnel_source,''),'(vazio)') fonte, count(*)::int n
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '3 days'
         GROUP BY 1,2 HAVING count(*) > 0 ORDER BY 1 DESC, 3 DESC`);
    let dia = '';
    for (const x of a) {
        const d = x.dia.toISOString().slice(0, 10);
        if (d !== dia) { dia = d; console.log('\n   ' + d); }
        console.log('      ' + String(x.fonte).slice(0, 38).padEnd(40) + String(x.n).padStart(5));
    }

    t('2. FONTES DE E-MAIL AO LONGO DO TEMPO (30 dias, por dia)');
    const b = await q(`
        SELECT (created_at AT TIME ZONE 'America/Sao_Paulo')::date dia,
               count(*) FILTER (WHERE funnel_source ILIKE '%checkout_abandon%'
                                  OR funnel_source ILIKE '%sale_cancel%'
                                  OR funnel_source ILIKE '%funnel_abandon%'
                                  OR funnel_source ILIKE '%recovery%'
                                  OR funnel_source ILIKE '%remarketing%'
                                  OR funnel_source ILIKE '%email_ac%')::int esteiras_ac,
               count(*) FILTER (WHERE funnel_source ILIKE '%blast%')::int blasts_resend,
               count(*) FILTER (WHERE funnel_source ILIKE '%email%')::int todo_email,
               count(*)::int total
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '30 days'
         GROUP BY 1 ORDER BY 1 DESC`);
    console.log('   ' + 'dia'.padEnd(12) + 'esteiras AC'.padStart(12) + 'blasts'.padStart(9) +
        'todo email'.padStart(12) + 'total'.padStart(8));
    for (const x of b) {
        console.log('   ' + x.dia.toISOString().slice(0, 10).padEnd(12) +
            String(x.esteiras_ac).padStart(12) + String(x.blasts_resend).padStart(9) +
            String(x.todo_email).padStart(12) + String(x.total).padStart(8));
    }

    t('3. TODAS AS FONTES QUE CONTÊM "email" (30 dias)');
    const c = await q(`
        SELECT funnel_source, count(*)::int n,
               min(created_at)::date de, max(created_at)::date ate
          FROM transactions
         WHERE lower(status)='approved' AND created_at > now()-interval '30 days'
           AND (funnel_source ILIKE '%email%' OR funnel_source ILIKE '%recovery%' OR funnel_source ILIKE '%remarket%')
         GROUP BY 1 ORDER BY 2 DESC`);
    for (const x of c) {
        console.log('   ' + String(x.funnel_source).slice(0, 34).padEnd(36) + String(x.n).padStart(6) +
            '   ' + x.de.toISOString().slice(0, 10) + ' → ' + x.ate.toISOString().slice(0, 10));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
