'use strict';
// READ-ONLY. Teste preciso: os enderecos de acesso que bouncaram sao o "bump"
// (look-alike) de um e-mail real que temos, ou sao typos/caixas mortas?
// Usa a MESMA funcao que o sistema usa, sem achismo.
const { Pool } = require('pg');
const { emailLookalike, resolveRealEmail } = require('../src/lib/email-lookalike');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
    const bo = (await pool.query(`
        SELECT DISTINCT lower(raw->'data'->'to'->>0) email
          FROM resend_events
         WHERE event_type='email.bounced' AND created_at > now()-interval '10 days'
           AND lower(raw->'data'->>'from') LIKE '%acesso@xaimonitor%'
           AND raw->'data'->'to'->>0 IS NOT NULL`)).rows.map(r => r.email);

    console.log('\n' + bo.length + ' endereços de acesso bouncaram nos últimos 10 dias\n');
    let resolviveis = 0, ehBump = 0, semNada = 0;
    const exemplos = [];

    for (const e of bo) {
        // 1) O sistema conseguiria resolver esse endereço pro real?
        let real = null;
        try { real = await resolveRealEmail(pool, e); } catch (_) {}
        const temReal = real && real !== e;
        if (temReal) resolviveis++;

        // 2) Esse endereço É o look-alike de algum lead real que temos?
        const r = await pool.query(
            `SELECT email FROM leads WHERE lower(email) <> $1 AND created_at > now()-interval '120 days'
              AND length(email) = length($1) - 1 LIMIT 200`, [e]).catch(() => ({ rows: [] }));
        let bumpDe = null;
        for (const cand of r.rows) {
            if ((emailLookalike(cand.email) || '').toLowerCase() === e) { bumpDe = cand.email; break; }
        }
        if (bumpDe) ehBump++;
        if (!temReal && !bumpDe) semNada++;
        if (exemplos.length < 12) exemplos.push({ e, real: temReal ? real : null, bumpDe });
    }

    console.log('   é o bump de um lead real que temos:      ' + ehBump);
    console.log('   o sistema resolveria pro e-mail real:    ' + resolviveis);
    console.log('   nenhum dos dois (typo/caixa morta):      ' + semNada);
    console.log('\n   amostra:');
    for (const x of exemplos) {
        console.log('   ' + x.e.padEnd(40) +
            (x.bumpDe ? '<- bump de ' + x.bumpDe : (x.real ? '<- resolveria p/ ' + x.real : '(sem correspondente)')));
    }
    await pool.end();
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
