/**
 * Application configuration constants
 */

const FB_PIXELS_BY_LANGUAGE = {
    en: [
        {
            id: '726299943423075',
            token: process.env.FB_PIXEL_TOKEN_EN || 'EAALZCphpZCmcIBQodgl2fJ81kKfOWRmhYmJPBVQSfOuBBbxfjOxg3HH6y03bqp8fAbZCoghz8d9HglfpbBeZBl7wTaBGvIWRqtNgoJCFz5lts434LKD5EhF26KZCFjICN9jwsEdDu4afDUYH8Ld5ZC9D8gRFq3Y884qotjlqIszrQAzZAju7qkt9OgMhX7X093PNQZDZD',
            name: '[PABLO NOVO] - [SPY INGLES] - [2025]'
        }
    ],
    es: [
        {
            id: '534495082571779',
            token: process.env.FB_PIXEL_TOKEN_ES || 'EAALZCphpZCmcIBQh5zHSNNj666RUi8XybMe3ZBRE31J9czSE04LBY4nZC9PBNG8SFNL4yCJf6zb9V88JkjNz55nTaIZC2wKSW22OhohIBY0IyYPYXTBFQTBVWUUIYDHhgZBf1CDVye724ekcSA6UbwSqJQPK8XYLEkvUfoJtXq7ktPv7qMOjloAx3jXdjUdJM3TgZDZD',
            name: 'PIXEL SPY ESPANHOL'
        }
    ],
    pt: [
        {
            id: '820651673268238',
            token: process.env.FB_PIXEL_TOKEN_PT || 'EAALZCphpZCmcIBSQhdRtOo82p9EZBBNNgS8h9JtwiArGDxZCPrjTVAWDdwzMWnZCEn0LKWK3sCVAlTpdQ1uSbWVrZA3ZBg0KBG1ikqSbRf0ZCfKUfjLsUnGZCZAghZBcTScPcG1m2462TkOZAgdaI3ZBs9WrfsAavlFhgtAMK5xMThatyPPobKkvwZCLtZCv63YyjbDmLxw3wZDZD',
            name: 'PIXEL SPY PORTUGUES'
        }
    ],
    fr: [
        {
            id: '1152754042657342',
            token: process.env.FB_PIXEL_TOKEN_FR || 'EAALZCphpZCmcIBRNf6zlLh4NEttMLWjZBLlIXVvyG7EEYNj0KUZCrlkcgbYLkfwiGfT4ZC9hcpftADrUTZC03Ghzz5bra0B16ZCxdfDs4NfSgL1gFFcWqQP7MUbx8RyUEb8Yq4mwKLExoWAnIiait6ZBb3LH2ZAZBfYnBDw1eUk8olUaLczZBC15t2OAjifiZC4Vi9zlYAZDZD',
            name: 'PIXEL SPY FRANCES'
        }
    ],
    // Italian funnel — dedicated pixel "spy italiano 2026".
    it: [
        {
            id: process.env.FB_PIXEL_ID_IT || '2428826447595834',
            token: process.env.FB_PIXEL_TOKEN_IT || 'EAALZCphpZCmcIBR73A2KJw1ml5AUeVkGicstEpsTnnjKYPzE5QX5vSTYXgVyOS4vQStPvrrcA15bidbP6qZBkmSmoZCBaU3vZCIbHFIB08w8nYvNWMbw1xPKKOE2RoZAHfZAIOUPZB3NXXSQU04mD7IgfXzZCBeLdlIS5ywTNvZCiJZBNYHZAT2NyZAO55cDUhz4tS7ZBdnwZDZD',
            name: 'PIXEL SPY ITALIANO 2026'
        }
    ],
    // German funnel — dedicated pixel. TODO: replace id + FB_PIXEL_TOKEN_DE with
    // the real German pixel once provided (env FB_PIXEL_ID_DE optional).
    de: [
        {
            id: process.env.FB_PIXEL_ID_DE || '1042189908225707',
            token: process.env.FB_PIXEL_TOKEN_DE || 'EAALZCphpZCmcIBRza1x5yEiB0ZBv77RDhiNZCHLQW4iZAFZA1xkrlmEk2hyImt42Tund0n2ZBOh3FT14y623LPzNZBaVNun1eEbI7ilqkGoRlMQOOVcLd6VxSFW8v6FTZBUrBnWUqTjvdVleOOcxyJydzS5dMmcjpPLa1V9srXzdHtTK8ZCYPRK4GT6FnFjpHz6dSZCZBQZDZD',
            name: 'PIXEL SPY ALEMAO 2026'
        }
    ]
};

const FB_PIXELS = FB_PIXELS_BY_LANGUAGE.en;
const FB_API_VERSION = 'v21.0';

// Dedicated pixel for the Instagram / "Gram Detect" funnel — kept separate from
// the shared WhatsApp SPY pixels so campaign optimization stays clean.
// Overridable via env (INSTA_PIXEL_ID_EN / INSTA_PIXEL_TOKEN_EN) but defaults
// to the real "GRAM SPY - 2026" pixel so it works without extra env setup.
const INSTA_PIXELS = {
    en: {
        id: process.env.INSTA_PIXEL_ID_EN || '1134490595915371',
        token: process.env.INSTA_PIXEL_TOKEN_EN || 'EAAP0prhcqykBTHS1ZAaTYXMt4GB0MJlpdvZCEFjYfJtzGw4kHl03BlWB3X6fGfTPjvZCe8tTePhCgZA0rfo1chSQQKSsE6tbyjYHKVltW6Kv4RPIJZBnptZAO5EdFV6dbjEE4MiDk5NzNEWdcUWK0KiVMDsDOFo3jHwFMuAGvWwDXGqtlLnDZAfEatEp9GoEcPxTQZDZD',
        name: 'PIXEL PABLO ZAP E INSTA 2027'
    },
    es: {
        id: process.env.INSTA_PIXEL_ID_ES || '534495082571779',
        token: process.env.INSTA_PIXEL_TOKEN_ES || (FB_PIXELS_BY_LANGUAGE.es[0] && FB_PIXELS_BY_LANGUAGE.es[0].token) || '',
        name: 'PIXEL SPY ESPANHOL'
    }
};

// Pixel próprio do funil Tinder inglês ("TINDER SPY - INGLES").
// Não mistura com o GRAM SPY. Override: TINDER_PIXEL_ID_EN / TINDER_PIXEL_TOKEN_EN.
const TINDER_PIXELS = {
    en: {
        id: process.env.TINDER_PIXEL_ID_EN || '1073494625412903',
        token: process.env.TINDER_PIXEL_TOKEN_EN || 'EAALZCphpZCmcIBSoUQJTTKa6jCmEFOfwykmkmedtZA1ZAhPyOlTT56zPz9vJbNxZCJBIpEQOSPleeVrVaUuSv99GegjudUnEcoluGXFOxAsZB6amXYYzaqup2ZAzZA9D6ChJee3kcZCMtuZBfZBxRCTFVloQB0pXVXjhZB8Y3abe933ZA57WfbcIzVJJeQMtSqKdOcqXijAZDZD',
        name: 'TINDER SPY - INGLES'
    }
};

// Pixel do funil Vireon (/dfc). O token fica no servidor: o browser só manda
// funnel=vireon e o CAPI resolve id+token aqui.
const VIREON_PIXEL = {
    id: process.env.VIREON_FB_PIXEL_ID || '1409241008943823',
    token: process.env.VIREON_FB_PIXEL_TOKEN || 'EAAP0prhcqykBTIXKf9TMXv4MV57XTHs1OdEpM3l1Ua5QFXz3e0bWiPZAEFD1YXZAr8IGuAlitZBB92WT2QZAGRdmGvov2IFrzY1keBjI2WteS32PUPadOQoEQZCnZAskBDHZBtLezPy2gtpxsPFfXRyWUcyZBXFZAG4kjnZBSWPZAnNFNynZCZBkEC2P2V39l8muY4uys6wZDZD',
    name: 'VIREON'
};

const ALLOWED_ORIGINS = [
    'https://zappdetect.com',
    'https://www.zappdetect.com',
    'https://perfect.zappdetect.com',
    'https://gbperfect.zappdetect.com',
    'http://gbperfect.zappdetect.com',
    'https://go.zappdetect.com',
    'https://mtz-en.zappdetect.com',
    'https://mtz-es.zappdetect.com',
    'http://localhost:3000',
    'http://localhost:5500',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5500'
];

if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    ALLOWED_ORIGINS.push(`https://${process.env.RAILWAY_PUBLIC_DOMAIN}`);
}
if (process.env.RAILWAY_STATIC_URL) {
    ALLOWED_ORIGINS.push(process.env.RAILWAY_STATIC_URL.startsWith('http') 
        ? process.env.RAILWAY_STATIC_URL 
        : `https://${process.env.RAILWAY_STATIC_URL}`);
}

// NOTE: When adding a new product, also add its numeric code to VALID_PRODUCT_CODES below
// AND extend the corresponding upsell SQL match (and the `front` NOT-exclusion list).
// New "MZ" line (2026-04-24): up1=353035 (Vault), up2=353037 (Tracker), up3=353038 (Instant) for EN;
// up1=353042 (Recuperación), up2=353043 (Visión), up3=353044 (Sin Esperas) for ES.
const UPSELL_SQL = {
    up1: `(t.product ILIKE '%Message Vault%' OR t.product ILIKE '%349241%' OR t.product ILIKE '%341443%' OR t.product ILIKE '%353035%' OR t.product ILIKE '%PPPBF591%' OR t.product ILIKE '%Recuperación Total%' OR t.product ILIKE '%349261%' OR t.product ILIKE '%341452%' OR t.product ILIKE '%353042%')`,
    up2: `(t.product ILIKE '%360%' OR t.product ILIKE '%Tracker%' OR t.product ILIKE '%349242%' OR t.product ILIKE '%341444%' OR t.product ILIKE '%353037%' OR t.product ILIKE '%PPPBF592%' OR t.product ILIKE '%Visión Total%' OR t.product ILIKE '%349266%' OR t.product ILIKE '%341453%' OR t.product ILIKE '%353043%')`,
    up3: `(t.product ILIKE '%Instant Access%' OR t.product ILIKE '%VIP Priority%' OR t.product ILIKE '%Priority Access%' OR t.product ILIKE '%349243%' OR t.product ILIKE '%341448%' OR t.product ILIKE '%353038%' OR t.product ILIKE '%PPPBF593%' OR t.product ILIKE '%Sin Esperas%' OR t.product ILIKE '%349267%' OR t.product ILIKE '%341454%' OR t.product ILIKE '%353044%')`,
    up4: `(t.product ILIKE '%Behavior Analyst%' OR t.product ILIKE '%Analista de Comportamiento%' OR t.product ILIKE '%Invisible Mode%' OR t.product ILIKE '%PPPBF594%' OR t.product ILIKE '%349244%' OR t.product ILIKE '%341449%' OR t.product ILIKE '%349268%' OR t.product ILIKE '%341455%')`,
    up5: `(t.product ILIKE '%Live Room%' OR t.product ILIKE '%Camera%' OR t.product ILIKE '%Surveillance%' OR t.product ILIKE '%Live Activity%' OR t.product ILIKE '%Activity Radar%' OR t.product ILIKE '%PPPBF595%' OR t.product ILIKE '%Cámara%' OR t.product ILIKE '%Vigilancia%')`,
    up6: `(t.product ILIKE '%Multi-Device%' OR t.product ILIKE '%MultiDevice%' OR t.product ILIKE '%Multi Device%' OR t.product ILIKE '%Multi-Profile%' OR t.product ILIKE '%Multi Profile%' OR t.product ILIKE '%PPPBF596%' OR t.product ILIKE '%Múltiples Dispositivos%' OR t.product ILIKE '%Multi Dispositivo%')`,
    up7: `(t.product ILIKE '%AI Behavior%' OR t.product ILIKE '%Smart Pattern%' OR t.product ILIKE '%PPPBF597%' OR t.product ILIKE '%Comportamiento IA%' OR t.product ILIKE '%Patrón Inteligente%')`,
    front: `NOT (t.product ILIKE '%PPPBF591%' OR t.product ILIKE '%PPPBF592%' OR t.product ILIKE '%PPPBF593%' OR t.product ILIKE '%PPPBF594%' OR t.product ILIKE '%PPPBF595%' OR t.product ILIKE '%PPPBF596%' OR t.product ILIKE '%PPPBF597%' OR t.product ILIKE '%VIP Priority%' OR t.product ILIKE '%Priority Access%' OR t.product ILIKE '%Invisible Mode%' OR t.product ILIKE '%Live Activity%' OR t.product ILIKE '%Activity Radar%' OR t.product ILIKE '%Multi-Profile%' OR t.product ILIKE '%Multi Profile%' OR t.product ILIKE '%Message Vault%' OR t.product ILIKE '%349241%' OR t.product ILIKE '%341443%' OR t.product ILIKE '%353035%' OR t.product ILIKE '%Recuperación Total%' OR t.product ILIKE '%349261%' OR t.product ILIKE '%341452%' OR t.product ILIKE '%353042%' OR t.product ILIKE '%360%' OR t.product ILIKE '%Tracker%' OR t.product ILIKE '%349242%' OR t.product ILIKE '%341444%' OR t.product ILIKE '%353037%' OR t.product ILIKE '%Visión Total%' OR t.product ILIKE '%349266%' OR t.product ILIKE '%341453%' OR t.product ILIKE '%353043%' OR t.product ILIKE '%Instant Access%' OR t.product ILIKE '%349243%' OR t.product ILIKE '%341448%' OR t.product ILIKE '%353038%' OR t.product ILIKE '%Sin Esperas%' OR t.product ILIKE '%349267%' OR t.product ILIKE '%341454%' OR t.product ILIKE '%353044%' OR t.product ILIKE '%Behavior Analyst%' OR t.product ILIKE '%Analista de Comportamiento%' OR t.product ILIKE '%349244%' OR t.product ILIKE '%341449%' OR t.product ILIKE '%349268%' OR t.product ILIKE '%341455%' OR t.product ILIKE '%Live Room%' OR t.product ILIKE '%Camera%' OR t.product ILIKE '%Surveillance%' OR t.product ILIKE '%Cámara%' OR t.product ILIKE '%Vigilancia%' OR t.product ILIKE '%Multi-Device%' OR t.product ILIKE '%MultiDevice%' OR t.product ILIKE '%Múltiples Dispositivos%' OR t.product ILIKE '%Multi Dispositivo%' OR t.product ILIKE '%AI Behavior%' OR t.product ILIKE '%Smart Pattern%' OR t.product ILIKE '%Comportamiento IA%' OR t.product ILIKE '%Patrón Inteligente%')`
};

const ZAPI_INSTANCE = process.env.ZAPI_INSTANCE_ID || '';
const ZAPI_TOKEN = process.env.ZAPI_TOKEN || '';
const ZAPI_CLIENT_TOKEN = process.env.ZAPI_CLIENT_TOKEN || '';
const ZAPI_BASE_URL = `https://api.z-api.io/instances/${ZAPI_INSTANCE}/token/${ZAPI_TOKEN}`;

// ActiveCampaign Configuration
const AC_API_URL = process.env.AC_API_URL || 'https://matheus0597.api-us1.com';
const AC_API_KEY = process.env.AC_API_KEY || '';

const VALID_PRODUCT_CODES = [
    '341972', '349241', '349242', '349243',
    '330254', '341443', '341444', '341448',
    '349260', '349261', '349266', '349267',
    '338375', '341452', '341453', '341454',
    // ── Monetizze "MZ" line (added 2026-04-24) ──
    // EN: ZapSpy.AI MZ (front), Message Vault MZ (up1), 360° Tracker MZ (up2), Instant Access MZ (up3)
    '353034', '353035', '353037', '353038',
    // ES: Detector de Infidelidad MZ (front), Recuperación Total MZ (up1), Visión Total MZ (up2), VIP Sin Esperas MZ (up3)
    '353040', '353042', '353043', '353044',
    // ── Instagram "Gram Detect" line (PerfectPay, added 2026-07-17) ──
    // front=PPPBF590, up1=PPPBF591 (Message Vault), up2=PPPBF592 (360° Tracker),
    // up3=PPPBF593 (VIP Priority Access), up4=PPPBF594 (Invisible Mode Pro),
    // up5=PPPBF595 (Live Activity Radar), up6=PPPBF596 (Multi-Profile License),
    // up7=PPPBF597 (AI Behavior Analyst)
    'PPPBF590', 'PPPBF591', 'PPPBF592', 'PPPBF593', 'PPPBF594', 'PPPBF595', 'PPPBF596', 'PPPBF597'
];

// ── Aviso de segurança: tokens de CAPI sem env (usando fallback hardcoded) ──
// Os tokens do Meta abaixo têm default no código só pra não quebrar em dev. Em
// produção o correto é setar as envs e ROTACIONAR os tokens (os versionados
// devem ser considerados comprometidos). Este aviso lista o que ainda depende
// do fallback — NÃO remove o default (removê-lo sem env derrubaria o CAPI).
(function warnMissingTokenEnvs() {
    const envs = [
        'FB_PIXEL_TOKEN_EN', 'FB_PIXEL_TOKEN_ES', 'FB_PIXEL_TOKEN_PT',
        'FB_PIXEL_TOKEN_FR', 'FB_PIXEL_TOKEN_IT', 'FB_PIXEL_TOKEN_DE',
        'INSTA_PIXEL_TOKEN_EN',
        'TINDER_PIXEL_TOKEN_EN',
        'VIREON_FB_PIXEL_TOKEN'
    ];
    const missing = envs.filter(k => !process.env[k]);
    if (missing.length) {
        console.warn(`⚠️ CAPI: usando token HARDCODED (env ausente) para: ${missing.join(', ')}. Rotacione no Meta e configure a env no Railway.`);
    }
})();

module.exports = {
    FB_PIXELS_BY_LANGUAGE,
    INSTA_PIXELS,
    TINDER_PIXELS,
    VIREON_PIXEL,
    FB_PIXELS,
    FB_API_VERSION,
    ALLOWED_ORIGINS,
    UPSELL_SQL,
    ZAPI_INSTANCE,
    ZAPI_TOKEN,
    ZAPI_CLIENT_TOKEN,
    ZAPI_BASE_URL,
    VALID_PRODUCT_CODES,
    AC_API_URL,
    AC_API_KEY
};
