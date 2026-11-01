'use strict';
/**
 * READ-ONLY. Monta a proposta de mapa plano -> link de checkout, pra conferencia
 * humana ANTES de virar codigo.
 *
 * O link sai das paginas reais do funil (a mesma URL que o comprador clicou),
 * nao de suposicao: WhatsApp em perfectpay/<idioma>/, Instagram em
 * backend/public/insta-stalker/<lang>/. Onde a derivacao nao e' segura, marca
 * DUVIDA em vez de chutar — mandar a pessoa pro preco errado e' pior que nao
 * mandar e-mail.
 */
const fs = require('fs'), path = require('path');
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const RAIZ = path.resolve(__dirname, '..', '..');
const WPP = path.join(RAIZ, 'perfectpay');
const INSTA = path.join(RAIZ, 'backend', 'public', 'insta-stalker');
const DIR_WPP = { en: 'ingles', es: 'espanhol', pt: 'portugues', fr: 'frances', it: 'italiano', de: 'alemao' };

const ppuDe = (arquivo) => {
    if (!fs.existsSync(arquivo)) return null;
    const m = fs.readFileSync(arquivo, 'utf8').match(/go\.(?:centerpag\.com|perfectpay\.com\.br)\/(PPU[A-Z0-9]+)/);
    return m ? m[1] : null;
};
const urlDe = (ppu, lang) => ppu
    ? `https://go.${lang === 'pt' ? 'perfectpay.com.br' : 'centerpag.com'}/${ppu}?upsell=true`
    : null;

// Fronts do Instagram: os PPU vivem como default no insta-stalker.js (e no
// admin-blast-insta-recovery.js pra variante 50% OFF). Copiados de lá, não
// adivinhados — se mudarem lá, esta tabela tem que mudar junto.
const FRONT_INSTA = {
    en: { basic: 'PPU38CQEC2I', complete: 'PPU38CQEC32', basic50: 'PPU38CQEHBO', complete50: 'PPU38CQEHBP' },
    es: { basic: 'PPU38CQEEPN', complete: 'PPU38CQEEPO' },
    pt: { basic: 'PPU38CQEIUL', complete: 'PPU38CQF1EA' },
    fr: { basic: 'PPU38CQEF7J', complete: 'PPU38CQEF7K' },
    it: { basic: 'PPU38CQEINQ', complete: 'PPU38CQEINR' },
    de: { basic: 'PPU38CQEIOE', complete: 'PPU38CQEIOF' },
};

// Funil + idioma saem do NOME do produto (é o que a PerfectPay manda de volta).
function identifica(produto) {
    const p = String(produto || '');
    if (/^Gram Espi[ãa]o/i.test(p)) return { funil: 'insta', lang: 'pt' };
    if (/^Gram Esp[íi]a/i.test(p)) return { funil: 'insta', lang: 'es' };
    if (/^Gram Detect/i.test(p)) return { funil: 'insta', lang: 'en' };
    if (/^(ZapSpy\.ai|X Ai)/i.test(p)) return { funil: 'wpp', lang: 'en' };
    if (/Infidelidad|Recuperaci[óo]n Total|Visi[óo]n Total/i.test(p)) return { funil: 'wpp', lang: 'es' };
    return null;
}

(async () => {
    const { rows } = await pool.query(`
        SELECT body->'plan'->>'code' plano_code,
               left(COALESCE(body->'product'->>'name','?'),38) produto,
               COALESCE(body->'plan'->>'name','?') plano,
               count(*)::int recusas,
               round(sum(COALESCE(NULLIF(body->>'sale_amount','')::numeric,0)),2) usd
          FROM postback_logs
         WHERE created_at > now()-interval '30 days'
           AND body->>'sale_status_enum' IN ('5','6')
           AND body->>'sale_status_detail' IS NOT NULL
           AND COALESCE(body->>'sale_status_enum_key','') <> 'approved'
           AND COALESCE(body->'product'->>'name', body->>'productName','')
               !~* 'Spy App Credits|Gram Detect credits|Cr.ditos Gram|Console Boost'
           AND body->'plan'->>'code' IS NOT NULL
         GROUP BY 1,2,3 ORDER BY 5 DESC`);

    console.log('PLANO_CODE   PRODUTO                       PLANO                  US$    LINK PROPOSTO');
    console.log('-'.repeat(140));
    let ok = 0, duvida = 0, usdOk = 0, usdDuv = 0;
    for (const r of rows) {
        const id = identifica(r.produto);
        const up = (r.plano.match(/^UP\s*(\d)/i) || [])[1];
        let link = null, nota = '';
        if (!id) { nota = 'DUVIDA: funil/idioma nao identificado pelo nome'; }
        else if (!up && /upsell/i.test(r.plano)) {
            // Plano chamado só "UPSELL", sem número: não dá pra saber QUAL upsell.
            // Cair na regra de front aqui mandaria a pessoa pro produto errado.
            nota = 'DUVIDA: plano "UPSELL" sem numero — nao da pra saber qual';
        }
        else if (up) {
            const arq = id.funil === 'insta'
                ? path.join(INSTA, id.lang, 'upsell', 'up' + up, 'index.html')
                : path.join(WPP, DIR_WPP[id.lang], 'upsell', 'up' + up, 'index.html');
            link = urlDe(ppuDe(arq), id.lang);
            if (!link) nota = 'DUVIDA: pagina do up' + up + ' nao encontrada';
        } else {
            // Front: o plano diz a VARIANTE (preço). Só resolvo com certeza o par
            // basic/complete do Instagram; as variantes de e-mail e o BACK 50%
            // do WhatsApp tem escada de preco propria e precisam da sua conferencia.
            if (id.funil === 'insta') {
                const meia = /50%\s*off/i.test(r.plano);
                const completo = /complete/i.test(r.plano);
                const t = FRONT_INSTA[id.lang] || {};
                const ppu = meia ? (completo ? t.complete50 : t.basic50) : (completo ? t.complete : t.basic);
                link = urlDe(ppu, id.lang);
                if (!link) nota = `DUVIDA: front ${id.lang} ${meia ? '50%OFF ' : ''}nao mapeado`;
            } else {
                nota = 'DUVIDA: front do WhatsApp tem escada de preco (EMAIL 1-4, BACK 50%)';
            }
        }
        const bom = link && !/DUVIDA/.test(nota);
        if (bom) { ok++; usdOk += Number(r.usd); } else { duvida++; usdDuv += Number(r.usd); }
        console.log(
            String(r.plano_code).padEnd(13) + String(r.produto).padEnd(30) +
            String(r.plano).slice(0, 32).padEnd(34) + String(r.usd).padStart(8) + '  ' +
            (bom ? link : nota));
    }
    console.log('-'.repeat(140));
    console.log(`RESOLVIDOS COM CERTEZA: ${ok} planos, US$ ${usdOk.toFixed(2)}`);
    console.log(`PRECISAM DA SUA CONFERENCIA: ${duvida} planos, US$ ${usdDuv.toFixed(2)}`);
    await pool.end();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
