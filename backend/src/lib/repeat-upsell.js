'use strict';

/**
 * Depois da recarga de créditos o lead cai no MESMO funil de upsell
 * (mesmos códigos PerfectPay). A 1ª compra de cada upsell (up1–up7) dispara
 * Purchase; a recompra do mesmo slot pelo mesmo e-mail NÃO dispara.
 * Front e um upsell que o lead ainda não comprou continuam enviando.
 */

const UPSELL_CODES = {
    upsell1: new Set([
        'PPPBE8FH', 'PPPBEGMG', 'PPPBEGMJ', 'PPPBF3OF', 'PPPBF591', 'PPPBF5IQ', 'PPPBF5LB',
        'PPPBFG5D', 'PPPBFG55', 'PPPBFIB1', 'PPPBFIAN', 'PPPBFLMJ',
        '349241', '341443', '353035', '349261', '341452', '353042',
    ]),
    upsell2: new Set([
        'PPPBE8FI', 'PPPBEGMH', 'PPPBEGMK', 'PPPBF3OG', 'PPPBF592', 'PPPBF5IR', 'PPPBF5LC',
        'PPPBFG5E', 'PPPBFG56', 'PPPBFIB2', 'PPPBFIAO', 'PPPBFLMK',
        '349242', '341444', '353037', '349266', '341453', '353043',
    ]),
    upsell3: new Set([
        'PPPBE8FJ', 'PPPBEGMI', 'PPPBEGML', 'PPPBF3OH', 'PPPBF593', 'PPPBF5IS', 'PPPBF5LD',
        'PPPBFG5F', 'PPPBFG57', 'PPPBFIB3', 'PPPBFIAP', 'PPPBFLML',
        '349243', '341448', '353038', '349267', '341454', '353044',
    ]),
    upsell4: new Set([
        'PPPBF334', 'PPPBF3O7', 'PPPBF3OI', 'PPPBF594', 'PPPBF5IT', 'PPPBF5LE',
        'PPPBFG5G', 'PPPBFG58', 'PPPBFIB4', 'PPPBFIAQ', 'PPPBFLMM',
    ]),
    upsell5: new Set([
        'PPPBF335', 'PPPBF3O8', 'PPPBF3OJ', 'PPPBF595', 'PPPBF5J0', 'PPPBF5LF',
        'PPPBFG5H', 'PPPBFG59', 'PPPBFIB5', 'PPPBFIAR', 'PPPBFLMN',
    ]),
    upsell6: new Set([
        'PPPBF336', 'PPPBF3O9', 'PPPBF3OK', 'PPPBF596', 'PPPBF5J1', 'PPPBF5LG',
        'PPPBFG5I', 'PPPBFG5A', 'PPPBFIB6', 'PPPBFIAS', 'PPPBFLMO',
    ]),
    upsell7: new Set([
        'PPPBF337', 'PPPBF3OA', 'PPPBF3OL', 'PPPBF597', 'PPPBF5J2', 'PPPBF5LH',
        'PPPBFG5J', 'PPPBFG5B', 'PPPBFIB7', 'PPPBFIAT', 'PPPBFLMP',
    ]),
};

function isUpsellSlot(slot) {
    return /^upsell[1-7]$/.test(String(slot || ''));
}

function extractProductCode(rawData) {
    if (!rawData) return null;
    try {
        const raw = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
        return raw.product?.code
            || raw.produto?.codigo
            || raw['produto.codigo']
            || raw.code
            || raw.plan?.code
            || null;
    } catch (e) {
        return null;
    }
}

function classifyUpsellSlot(productName, productCode) {
    const code = String(productCode || '').toUpperCase();
    for (const [slot, codes] of Object.entries(UPSELL_CODES)) {
        if (code && codes.has(code)) return slot;
    }

    const n = (productName || '').toLowerCase();
    if (!n) return 'front';

    if (n.includes('message vault') || n.includes('coffre à messages') || n.includes('coffre a messages')
        || n.includes('bóveda') || n.includes('boveda') || n.includes('recuperación total')
        || n.includes('recuperacao total') || n.includes('récupération') || n.includes('recupero totale')
        || n.includes('genesung')) {
        return 'upsell1';
    }
    if (n.includes('360') || n.includes('traqueur') || n.includes('tracker') || n.includes('rastreador')
        || n.includes('visión total') || n.includes('vision totale') || n.includes('visione totale')
        || n.includes('rundum-sicht') || n.includes('rundum')) {
        return 'upsell2';
    }
    if (n.includes('instant access') || n.includes('vip priority') || n.includes('priority access')
        || n.includes('acceso vip') || n.includes('sin esperas') || n.includes("pas d'attente")
        || n.includes('nessuna attesa') || n.includes('keine wartezeit') || n.includes('wartezeit')) {
        return 'upsell3';
    }
    if (n.includes('invisibility') || n.includes('invisible mode') || n.includes('modo invisible')
        || n.includes('invisible pro') || n.includes('cloak') || n.includes('manto invisible')
        || n.includes('mode fantôme') || n.includes('fantome') || n.includes('modalità invisibile')
        || n.includes('unsichtbarkeitsmodus')) {
        return 'upsell4';
    }
    if (n.includes('live room') || n.includes('live access') || n.includes('live activity')
        || n.includes('activity radar') || n.includes('radar de actividad') || n.includes('actividad en vivo')
        || n.includes('acceso en vivo') || n.includes('salle en direct') || n.includes('stanza in diretta')
        || n.includes('live-raum')) {
        return 'upsell5';
    }
    if (n.includes('multi-device') || n.includes('multi-profile') || n.includes('multi profile')
        || n.includes('multiperfil') || n.includes('licencia multi') || n.includes('multi-dispositivo')
        || n.includes('multi-appareil') || n.includes('multi-gerät')) {
        return 'upsell6';
    }
    if (n.includes('behavior analyst') || n.includes('analista de comportamiento')
        || n.includes('analyste comportemental') || n.includes('analyste de comportement')
        || n.includes('analista comportamentale') || n.includes('verhaltensanalyst')) {
        return 'upsell7';
    }
    return 'front';
}

async function alreadyBoughtThisUpsell(pool, {
    email, productName, productCode, productType, currentTransactionId,
} = {}) {
    if (!email) return false;
    const slot = isUpsellSlot(productType)
        ? productType
        : classifyUpsellSlot(productName, productCode);
    if (!isUpsellSlot(slot)) return false;

    try {
        const r = await pool.query(`
            SELECT t.transaction_id, t.product, t.raw_data
            FROM transactions t
            WHERE LOWER(t.email) = LOWER($1)
              AND t.status = 'approved'
              AND t.transaction_id <> $2
              AND t.created_at < COALESCE(
                    (SELECT created_at FROM transactions WHERE transaction_id = $2),
                    NOW()
                  )
            ORDER BY t.created_at DESC
            LIMIT 80
        `, [email, currentTransactionId || '']);

        const code = String(productCode || '').toUpperCase();
        for (const row of r.rows) {
            const prevCode = extractProductCode(row.raw_data);
            if (code && prevCode && String(prevCode).toUpperCase() === code) return true;
            const prevSlot = classifyUpsellSlot(row.product, prevCode);
            if (prevSlot === slot) return true;
        }
    } catch (e) {
        console.error('alreadyBoughtThisUpsell:', e.message);
    }
    return false;
}

module.exports = {
    UPSELL_CODES,
    isUpsellSlot,
    extractProductCode,
    classifyUpsellSlot,
    alreadyBoughtThisUpsell,
};
