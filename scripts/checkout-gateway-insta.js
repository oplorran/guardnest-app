'use strict';

/**
 * Injeta a leitura do gateway escolhido no painel em todos os checkout.js do
 * funil de Instagram (en + cópias localizadas + replica /aff).
 *
 * O EN é o modelo: já tem roteamento PPA (PerfectPay) e passa a olhar
 * `config.gateway_<lang>` primeiro. Os outros idiomas só tinham as URLs do
 * próprio idioma — aqui ganham a mesma precedência.
 */

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', 'backend', 'public');

const LOCAIS = ['insta-stalker', 'aff/insta-stalker'];
const IDIOMAS = ['en', 'es', 'es-iso', 'pt', 'pt-iso', 'fr', 'it', 'de'];

function urlForPlan(lang, comPPA) {
    const L = lang;
    const basic = `config.checkout_url_${L}_basic || config.checkout_url_${L} || config.checkout_url_en_basic || config.checkout_url_en`;
    const complete = `config.checkout_url_${L}_complete || config.checkout_url_${L} || config.checkout_url_en_complete || config.checkout_url_en`;

    const linhas = [
        '    function urlForPlan(config, plan) {',
        '        // Escolha do painel admin manda primeiro: é a decisão de negócio do',
        '        // produtor (forçar um processador num funil/idioma).',
        `        var _gw = String(config['gateway_' + LANGUAGE] || '').toLowerCase();`,
        '        if (_gw === \'paggins\') {',
        `            if (plan === 'basic') return config['gw_url_' + LANGUAGE + '_basic'] || ${`config.checkout_url_${L}_basic || config.checkout_url_${L} || config.checkout_url_en_basic || config.checkout_url_en`};`,
        `            return config['gw_url_' + LANGUAGE + '_complete'] || ${complete};`,
        '        }',
        '        if (_gw === \'perfectpay\') {',
        `            if (plan === 'basic') return config['gw_url_' + LANGUAGE + '_basic'] || config.pp_checkout_url_${L}_basic || config.pp_checkout_url_${L} || config.pp_checkout_url_en_basic || ${basic};`,
        `            return config['gw_url_' + LANGUAGE + '_complete'] || config.pp_checkout_url_${L}_complete || config.pp_checkout_url_${L} || config.pp_checkout_url_en_complete || ${complete};`,
        '        }',
    ];

    if (comPPA) {
        linhas.push(
            '        // Sem escolha no painel: afiliado PPA vai de PerfectPay (padrão antigo).',
            '        var _aff = \'\';',
            '        try { _aff = localStorage.getItem(\'affiliateRef\') || localStorage.getItem(\'pp_ref\') || \'\'; } catch(e){}',
            '        var _isPPA = /^PPA[0-9A-Z]{3,}$/i.test(_aff);',
            '        if (_isPPA) {',
            `            if (plan === 'basic') return config.pp_checkout_url_${L}_basic || ${basic};`,
            `            return config.pp_checkout_url_${L}_complete || ${complete};`,
            '        }',
        );
    }

    linhas.push(
        `        if (plan === 'basic') return ${basic};`,
        `        return ${complete};`,
        '    }',
    );
    return linhas.join('\n');
}

let trocados = 0;

for (const local of LOCAIS) {
    for (const lang of IDIOMAS) {
        const arq = path.join(RAIZ, local, lang, 'js', 'checkout.js');
        if (!fs.existsSync(arq)) continue;
        const original = fs.readFileSync(arq, 'utf8');

        // Só mexe em arquivo que ainda tem o urlForPlan no formato antigo.
        const alvo = /    function urlForPlan\(config, plan\) \{[\s\S]*?\n    \}/;
        if (!alvo.test(original)) {
            console.log('  pulado (sem urlForPlan reconhecido):', path.relative(RAIZ, arq));
            continue;
        }
        // Formato novo usa `gw_url_`; o antigo, só as URLs do idioma.
        if (original.includes("config['gw_url_' + LANGUAGE")) {
            console.log('  já atualizado:', path.relative(RAIZ, arq));
            continue;
        }        // O EN já tinha o bloco PPA; os demais não.
        const novo = original.replace(alvo, urlForPlan(lang, true));
        fs.writeFileSync(arq, novo);
        trocados++;
        console.log('  ok:', path.relative(RAIZ, arq));
    }
}

console.log('arquivos atualizados:', trocados);
