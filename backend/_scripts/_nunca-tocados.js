'use strict';
// READ-ONLY. 108.945 nunca receberam nada. Sao de que funil/idioma?
// O disparo v4 so aceita funnel_language em: en|ingles|english|mtz-en
//                                            es|espanhol|spanish|mtz-es
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const q = async (s, p = []) => { try { return (await pool.query(s, p)).rows; } catch (e) { return [{ ERRO: e.message }]; } };
const t = (s) => console.log('\n' + '='.repeat(74) + '\n ' + s + '\n' + '='.repeat(74));
const p = (r) => r.forEach(x => console.log('  ' + Object.entries(x).map(([k, v]) => `${k}=${String(v).slice(0, 70)}`).join('  ')));

const COBERTO = `l.funnel_language IN ('en','ingles','english','mtz-en','es','espanhol','spanish','mtz-es')`;

// Elegivel = nao comprou, nao bloqueado, nao suprimido, nao reprovado no Million.
const ELEG = (col) => `
       NOT EXISTS (SELECT 1 FROM email_dispatch_log e WHERE lower(e.email)=${col} AND e.status='sent')
   AND NOT EXISTS (SELECT 1 FROM transactions x WHERE lower(x.email)=${col} AND x.status='approved')
   AND NOT EXISTS (SELECT 1 FROM global_blocks g WHERE g.active AND lower(g.email)=${col})
   AND NOT EXISTS (SELECT 1 FROM resend_suppressions s WHERE s.email=${col})
   AND NOT EXISTS (SELECT 1 FROM email_validation v WHERE v.email=${col} AND v.sendable=false)`;

(async () => {
    t('1) OS NUNCA-TOCADOS DA TABELA leads (ZapSpy/WhatsApp), por idioma');
    console.log('   coberto=SIM significa que o idioma entra na fila do disparo hoje.\n');
    p(await q(`
        SELECT COALESCE(NULLIF(l.funnel_language,''),'(NULO)') idioma,
               CASE WHEN ${COBERTO} THEN 'SIM' ELSE 'NAO' END coberto,
               count(DISTINCT lower(l.email))::int pessoas
          FROM leads l
         WHERE l.email IS NOT NULL AND l.email <> ''
           AND ${ELEG('lower(l.email)')}
         GROUP BY 1,2 ORDER BY 3 DESC LIMIT 25`));

    t('2) RESUMO leads: quanto esta fora da fila so por causa do idioma');
    p(await q(`
        SELECT CASE WHEN ${COBERTO} THEN 'entra na fila (en/es)' ELSE 'FORA da fila (idioma nao coberto)' END situacao,
               count(DISTINCT lower(l.email))::int pessoas
          FROM leads l
         WHERE l.email IS NOT NULL AND l.email <> ''
           AND ${ELEG('lower(l.email)')}
         GROUP BY 1 ORDER BY 2 DESC`));

    t('3) OS NUNCA-TOCADOS DA TABELA insta_stalker_leads (InstaSpy)');
    p(await q(`
        SELECT count(DISTINCT lower(i.email))::int pessoas
          FROM insta_stalker_leads i
         WHERE i.email IS NOT NULL AND i.email <> ''
           AND ${ELEG('lower(i.email)')}`));

    t('4) Esses do InstaSpy tambem estao em leads, ou sao exclusivos?');
    p(await q(`
        SELECT CASE WHEN EXISTS (SELECT 1 FROM leads l WHERE lower(l.email)=lower(i.email))
                    THEN 'tambem esta em leads' ELSE 'SO existe em insta_stalker_leads' END onde,
               count(DISTINCT lower(i.email))::int pessoas
          FROM insta_stalker_leads i
         WHERE i.email IS NOT NULL AND i.email <> ''
           AND ${ELEG('lower(i.email)')}
         GROUP BY 1 ORDER BY 2 DESC`));

    t('5) Quantos dos nunca-tocados ja passaram no MillionVerifier (prontos pra enviar)');
    p(await q(`
        SELECT CASE WHEN v.email IS NULL THEN 'ainda NAO validado'
                    WHEN v.status='valid' THEN 'valid (melhor qualidade)'
                    ELSE 'sendable mas nao-valid (catch-all/unknown)' END situacao,
               count(*)::int pessoas
          FROM (
            SELECT DISTINCT lower(l.email) email FROM leads l
             WHERE l.email IS NOT NULL AND l.email <> '' AND ${COBERTO}
               AND ${ELEG('lower(l.email)')}
          ) b LEFT JOIN email_validation v ON v.email=b.email
         GROUP BY 1 ORDER BY 2 DESC`));

    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
