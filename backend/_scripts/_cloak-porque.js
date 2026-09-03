'use strict';
/**
 * POR QUE CAI NA WHITE PAGE — confere a configuração do cloaking na Render e
 * diz, regra por regra, o que aconteceria com um acesso seu.
 *
 *   cd backend
 *   node _scripts/_cloak-porque.js                       # só a config
 *   node _scripts/_cloak-porque.js <token-do-cb>          # confere o bypass
 *
 * Só leitura: consulta a API da Render e não altera nada.
 *
 * O token aparece na saída no formato CHAVE=valor de propósito — é a forma que a
 * redação do historico-export.js reconhece, então ele não vaza pro repositório.
 */
const https = require('https');

const TOKEN_TESTE = process.argv[2] || '';
const SERVICO = process.env.RENDER_SERVICE || 'zapspy-funnel';

const CHAVES = [
    'CLOAKING_ENABLED', 'CLOAKING_BYPASS_TOKEN', 'CLOAKING_ALLOWED_IPS',
    'CLOAKING_BLOCKED_COUNTRIES', 'CLOAKING_BLOCK_DESKTOP', 'CLOAKING_DOMAINS',
    'CLOAKING_WHITE_MODE', 'CLOAKING_WHITE_STRATEGY', 'CLOAKING_REQUIRE_CLICKID',
    'CLOAKING_WHITE_URLS', 'CLOAKING_FILTER_HEADERS', 'CLOAKING_GEOIP_LOCAL',
];

// Falha ALTO em erro de HTTP. A versao anterior devolvia o corpo do erro e o
// norm() abaixo o transformava em lista vazia — entao um 400 da API era lido
// como "nenhuma variavel definida", e o script afirmava com confianca que o
// CLOAKING_BYPASS_TOKEN nao existia quando ele estava lá. Diagnostico errado é
// pior que diagnostico nenhum: mandaria a gente mexer em producao sem motivo.
function pedir(host, caminho, headers) {
    return new Promise((ok, erro) => {
        https.get({ host, path: caminho, headers }, (r) => {
            let b = '';
            r.on('data', (d) => (b += d));
            r.on('end', () => {
                let j;
                try { j = JSON.parse(b); } catch {
                    return erro(new Error(`resposta invalida de ${caminho} (HTTP ${r.statusCode}): ${b.slice(0, 120)}`));
                }
                if (r.statusCode < 200 || r.statusCode >= 300) {
                    return erro(new Error(`API da Render devolveu HTTP ${r.statusCode} em ${caminho}: ${j.message || b.slice(0, 120)}`));
                }
                ok(j);
            });
        }).on('error', erro);
    });
}

function norm(x, caminho) {
    if (Array.isArray(x)) return x;
    const arr = x && (x.items || x.data);
    if (Array.isArray(arr)) return arr;
    throw new Error(`nao entendi a resposta de ${caminho}: ${JSON.stringify(x).slice(0, 120)}`);
}
const mascara = (v) => (!v ? '(vazio)' : v.length <= 8 ? '***' : `${v.slice(0, 4)}…${v.slice(-4)} (${v.length} ch)`);

(async () => {
    const rk = process.env.RENDER_API_KEY;
    if (!rk) throw new Error('RENDER_API_KEY ausente — exporte antes de rodar');
    const h = { Authorization: 'Bearer ' + rk, Accept: 'application/json' };

    const rotaSvcs = '/v1/services?limit=50';
    const svcs = norm(await pedir('api.render.com', rotaSvcs, h), rotaSvcs)
        .map((x) => x.service || x).filter(Boolean);
    const s = svcs.find((x) => x.name === SERVICO);
    if (!s) throw new Error(`servico "${SERVICO}" nao encontrado`);

    // limit=100 é o teto da API. Com 200 ela responde 400 "invalid limit: too
    // large" — foi o que fez este script reportar tudo como ausente.
    const rotaEnv = `/v1/services/${s.id}/env-vars?limit=100`;
    const vars = norm(await pedir('api.render.com', rotaEnv, h), rotaEnv)
        .map((x) => x.envVar || x).filter(Boolean);
    if (vars.length === 0) throw new Error('a API nao devolveu nenhuma variavel — nao vou adivinhar');
    const env = {};
    for (const k of CHAVES) {
        const hit = vars.find((v) => v.key === k);
        env[k] = hit ? hit.value : null;
    }

    console.log(`servico: ${s.name} (${s.id})\n`);
    console.log('CONFIGURACAO DO CLOAKING NA RENDER');
    for (const k of CHAVES) {
        const v = env[k];
        const mostra = k === 'CLOAKING_BYPASS_TOKEN' ? mascara(v) : (v === null ? '(nao definida -> usa o default do codigo)' : v);
        console.log(`  ${k.padEnd(28)} ${mostra}`);
    }

    // Defaults do codigo, pra saber o que vale de verdade quando a env nao existe.
    const ligado = (env.CLOAKING_ENABLED || 'true').toLowerCase() === 'true';
    const bloqDesktop = (env.CLOAKING_BLOCK_DESKTOP || 'true').toLowerCase() === 'true';
    const paises = (env.CLOAKING_BLOCKED_COUNTRIES || 'BR').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    const exigeClickId = (env.CLOAKING_REQUIRE_CLICKID || 'false').toLowerCase() === 'true';

    console.log('\nO QUE VALE NA PRATICA');
    console.log(`  cloaking ligado         ${ligado ? 'SIM' : 'NAO (tudo passa)'}`);
    console.log(`  bloqueia desktop        ${bloqDesktop ? 'SIM' : 'nao'}`);
    console.log(`  paises bloqueados       ${paises.join(', ') || '(nenhum)'}`);
    console.log(`  exige click id          ${exigeClickId ? 'SIM' : 'nao'}`);

    console.log('\nBYPASS');
    if (!env.CLOAKING_BYPASS_TOKEN) {
        console.log('  CLOAKING_BYPASS_TOKEN NAO ESTA DEFINIDA na Render.');
        console.log('  Sem ela o bloco de bypass do middleware nem executa: qualquer');
        console.log('  ?cb=... e ignorado e o acesso cai nas regras normais.');
    } else if (!TOKEN_TESTE) {
        console.log(`  token configurado: ${mascara(env.CLOAKING_BYPASS_TOKEN)}`);
        console.log('  (rode com o valor do seu ?cb=... pra comparar)');
    } else if (TOKEN_TESTE === env.CLOAKING_BYPASS_TOKEN) {
        console.log('  CONFERE. Seu ?cb= e o token certo — o bypass deveria funcionar.');
        console.log('  Se ainda cai na white, o problema esta antes: dominio fora de');
        console.log('  CLOAKING_DOMAINS, cookie cloak_bypass antigo, ou cache do CDN.');
    } else {
        console.log('  NAO CONFERE. Este e o motivo de voce cair na white page.');
        console.log(`    voce usou   : ${mascara(TOKEN_TESTE)}`);
        console.log(`    configurado : ${mascara(env.CLOAKING_BYPASS_TOKEN)}`);
        console.log('\n  Valor certo (copie o que vem depois do sinal de igual):');
        console.log(`    CLOAKING_BYPASS_TOKEN=${env.CLOAKING_BYPASS_TOKEN}`);
    }

    console.log('\nSE O BYPASS NAO PEGAR, a ordem das regras pra um acesso seu de');
    console.log('desktop no Brasil e: bot -> adspy -> referer -> clickid -> DESKTOP');
    console.log('-> pais. Voce e barrado no DESKTOP antes de chegar no pais, ou seja');
    console.log('trocar de rede/VPN nao resolve: precisa do token, ou abrir no celular.');
})().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
