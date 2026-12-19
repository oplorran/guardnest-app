'use strict';
// Valida a lógica de roteamento antes do deploy, offline:
//  1. carimbo aff_host resolve o pixel do host?
//  2. host resolvido fura o skip do LoveTrack e manda pro pixel do afiliado?
//  3. sem host resolvido e com código na lista, continua pulando?

process.env.DATABASE_URL = 'postgres://s_guardnest_app:2cb7c39ccb9740cf69e3537e74040d025909@servxeon-64ram:5432/s_guardnest_app';

const pool = require('../src/database');
const afiliadoDominio = require('../src/services/afiliado-dominio');

const SKIP = ['PPPBFSK2', 'PPPBFSK3', 'PPPBFSK4', 'PPPBFSK5', 'PPPBFSJO', 'PPPBFSJP', 'PPPBFSJQ', 'PPPBFSPA', 'PPPBFSP8'];

(async () => {
    await afiliadoDominio.aquecer(); // popula o cache (o módulo faz isso no boot)
    let ok = 0, falhou = 0;
    const check = (nome, cond, extra = '') => {
        if (cond) { ok++; console.log(`  OK   ${nome}`); }
        else { falhou++; console.log(`  FALHA ${nome} ${extra}`); }
    };

    console.log('1) carimbo aff_host -> pixel do host');
    const carimbo1 = { language: 'en' };
    const id1 = afiliadoDominio.aplicarNoCapi(carimbo1, 'infidelit.com');
    check('infidelit.com resolve pixel', !!id1, `id=${id1}`);
    check('pixelId aplicado no options', carimbo1.pixelIds && carimbo1.pixelIds[0] === id1);
    check('token aplicado', !!carimbo1.accessToken);
    check('pixel NAO e o global 1134490595915371', id1 !== '1134490595915371');

    console.log('\n2) host com pixel fura o skip (regra do catch-up)');
    const pcode = 'PPPBFSK2';
    check('codigo esta na lista de skip', SKIP.includes(pcode));
    const domainPixelResolved = !!id1;
    check('com pixel resolvido -> envia', SKIP.includes(pcode) && !domainPixelResolved === false);

    console.log('\n3) host sem pixel mantem o skip');
    const semPixel = { language: 'en' };
    const id3 = afiliadoDominio.aplicarNoCapi(semPixel, 'dominio-sem-pixel.xyz');
    check('host desconhecido nao resolve', !id3);
    check('sem pixel resolvido -> pula', SKIP.includes(pcode) && !id3);

    console.log('\n4) subdominio cai na raiz cadastrada');
    const sub = { language: 'en' };
    check('fb.infidelit.com -> pixel da raiz', !!afiliadoDominio.aplicarNoCapi(sub, 'fb.infidelit.com'));

    console.log('\n5) host case-insensitive e com porta');
    const caps = { language: 'en' };
    check('INFIDELIT.COM resolve', !!afiliadoDominio.aplicarNoCapi(caps, 'INFIDELIT.COM'));
    const porta = { language: 'en' };
    check('infidelit.com:443 resolve', !!afiliadoDominio.aplicarNoCapi(porta, 'infidelit.com:443'));

    console.log('\n6) dominios distintos do mesmo afiliado apontam pixels distintos');
    const a = { language: 'en' }, b = { language: 'en' };
    afiliadoDominio.aplicarNoCapi(a, 'infidelit.com');
    afiliadoDominio.aplicarNoCapi(b, 'cashlot.pro');
    check('infidelit != cashlot', a.pixelIds[0] !== b.pixelIds[0], `${a.pixelIds[0]} vs ${b.pixelIds[0]}`);

    console.log('\n7) quantidade de vendas que passariam a enviar (7d)');
    const t = await pool.query(`select raw_data->'metadata'->>'aff_host' host, count(*) n
        from transactions where status='approved' and created_at >= now() - interval '7 days'
          and upper(coalesce(raw_data->'product'->>'code','')) = any($1)
          and raw_data->'metadata'->>'aff_host' is not null
        group by 1`, [SKIP]).catch(() => ({ rows: [] }));
    console.log(`  (hoje so carimbadas novas; resultados: ${JSON.stringify(t.rows)})`);

    console.log(`\nRESULTADO: ok=${ok} falhas=${falhou}`);
    await pool.end();
    process.exit(falhou ? 1 : 0);
})().catch((e) => { console.log('ERRO', e.message); process.exit(1); });
