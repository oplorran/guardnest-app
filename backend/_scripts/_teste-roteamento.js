'use strict';
// Testa o roteamento carregando o servico de verdade, mas alimentando o estado
// dos dominios por fora (o modulo de banco compartilhado nao usa SSL e nao
// conecta daqui de fora; na Render conecta normal). Nao envia nada.
const { Pool } = require('pg');
const rb = require('../src/services/resend-blast');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const STEPS = (process.env.RESEND_WARMUP_STEPS ||
    '50,100,200,400,800,1500,2500,4000,6000,8000,10000').split(',').map(Number);

(async () => {
    const { rows } = await pool.query(
        `SELECT from_email, from_name, active, warmup_day FROM resend_blast_domains WHERE active`);
    // Mesma forma que listDomains() devolve.
    const doms = rows.map((d) => ({
        ...d,
        maturo: d.warmup_day >= STEPS.length - 1,
        daily_cap: STEPS[Math.min(d.warmup_day, STEPS.length - 1)],
        remaining_today: STEPS[Math.min(d.warmup_day, STEPS.length - 1)], // supõe dia zerado
    }));

    console.log('\nDOMÍNIOS');
    for (const d of doms)
        console.log('   ' + d.from_email.padEnd(24) + 'dia=' + String(d.warmup_day).padStart(2) +
            '  teto=' + String(d.daily_cap).padStart(5) + '  maduro=' + String(d.maturo).padEnd(6) +
            'aceitaMicrosoft=' + rb.aceitaMicrosoft(d));

    console.log('\nROTEAMENTO (quem receberia cada tipo)');
    for (const em of ['fulano@gmail.com', 'fulano@hotmail.com', 'fulano@outlook.com',
        'fulano@live.com.br', 'fulano@yahoo.com', 'fulano@empresa.com.br']) {
        const ms = rb.isMicrosoft(em);
        const d = await rb.pickDomain(doms, { microsoft: ms });
        console.log('   ' + em.padEnd(24) + 'microsoft=' + String(ms).padEnd(6) +
            '->  ' + (d ? d.from_email : 'NENHUM (pulado)'));
    }

    console.log('\nSE SÓ O AGENCIAGRAM (dia 0) TIVESSE ORÇAMENTO');
    const so = doms.filter((d) => /agenciagram/.test(d.from_email));
    for (const em of ['fulano@gmail.com', 'fulano@hotmail.com']) {
        const d = await rb.pickDomain(so, { microsoft: rb.isMicrosoft(em) });
        console.log('   ' + em.padEnd(24) + '->  ' + (d ? d.from_email : 'NENHUM (pulado, como queremos)'));
    }

    console.log('\nNÃO CONFIRMADO (catch-all/unknown) — exige domínio maduro');
    const d2 = await rb.pickDomain(doms, { maduroApenas: true });
    console.log('   ->  ' + (d2 ? d2.from_email : 'NENHUM (fica de fora, correto hoje)'));
    await pool.end();
    process.exit(0);
})().catch(e => { console.error('FATAL', e.message || e); process.exit(1); });
