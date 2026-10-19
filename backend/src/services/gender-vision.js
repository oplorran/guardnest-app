'use strict';

/**
 * gender-vision — classifica o GÊNERO pelo ROSTO da foto de perfil (visão).
 * ======================================================================
 *
 * O funil é acessado no mundo todo, então dicionário de nomes não cobre (nomes
 * árabes, asiáticos, indianos, africanos...). Aqui lemos a CARA: culturalmente
 * neutro. Usado só como HÍBRIDO (o nome resolve os óbvios de graça; a visão entra
 * nos que o nome não reconhece), e com CACHE por conta (pk) no banco — cada rosto
 * é classificado UMA vez globalmente, então o custo cai forte com o tempo.
 *
 * Modelo: OpenAI gpt-4o-mini (visão), detalhe "low" (barato; rosto basta).
 * Entrada: [{ pk, url }] (url = foto já pública via nosso proxy).
 * Saída:   { pk: 'male'|'female'|'unknown' }
 */

const pool = require('../database');

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const MODEL = process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini';
const BATCH = Math.min(Math.max(parseInt(process.env.GENDER_VISION_BATCH, 10) || 6, 1), 10);

function enabled() { return !!process.env.OPENAI_API_KEY; }

let schemaReady = null;
async function ensureSchema() {
    if (schemaReady) return schemaReady;
    schemaReady = pool.query(`
        CREATE TABLE IF NOT EXISTS insta_gender_cache (
            pk TEXT PRIMARY KEY,
            gender TEXT NOT NULL,
            source TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `).catch((e) => { schemaReady = null; throw e; });
    return schemaReady;
}

async function getCached(pks) {
    if (!pks.length) return {};
    try {
        await ensureSchema();
        const r = await pool.query(
            `SELECT pk, gender FROM insta_gender_cache WHERE pk = ANY($1::text[])`,
            [pks.map(String)]
        );
        const out = {};
        r.rows.forEach((x) => { out[x.pk] = x.gender; });
        return out;
    } catch (e) { return {}; }
}

async function setCached(entries) {
    // entries: [{pk, gender, source}]
    if (!entries.length) return;
    try {
        await ensureSchema();
        const values = [];
        const params = [];
        entries.forEach((e, i) => {
            params.push(String(e.pk), e.gender, e.source || 'vision');
            values.push(`($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`);
        });
        await pool.query(
            `INSERT INTO insta_gender_cache (pk, gender, source) VALUES ${values.join(',')}
             ON CONFLICT (pk) DO NOTHING`,
            params
        );
    } catch (e) { /* cache best-effort */ }
}

// Uma chamada de visão para um lote de imagens → array de 'male'/'female'/'unknown'.
async function visionBatch(urls) {
    const content = [{
        type: 'text',
        text: 'You are a precise classifier. For EACH image in order, output the gender of the '
            + 'main human face as one of: "male", "female", "unknown". Use "unknown" if there is '
            + 'no clear human face (logo, brand, object, group photo, cartoon). Respond ONLY with '
            + 'a compact JSON array of ' + urls.length + ' lowercase strings, no prose. Images:'
    }];
    urls.forEach((u) => content.push({ type: 'image_url', image_url: { url: u, detail: 'low' } }));

    const resp = await fetch(OPENAI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + process.env.OPENAI_API_KEY },
        body: JSON.stringify({
            model: MODEL,
            temperature: 0,
            max_tokens: 200,
            messages: [{ role: 'user', content }]
        })
    });
    if (!resp.ok) {
        const t = await resp.text().catch(() => '');
        throw new Error('vision ' + resp.status + ': ' + t.slice(0, 160));
    }
    const data = await resp.json();
    let txt = (((data.choices || [])[0] || {}).message || {}).content || '';
    txt = String(txt).replace(/```json|```/g, '').trim();
    let arr;
    try { arr = JSON.parse(txt); } catch (e) {
        const m = txt.match(/\[[\s\S]*\]/);
        arr = m ? JSON.parse(m[0]) : [];
    }
    return (Array.isArray(arr) ? arr : []).map((g) => {
        g = String(g || '').toLowerCase();
        return (g === 'male' || g === 'female') ? g : 'unknown';
    });
}

/**
 * classifyGenders(items) — items: [{ pk, url }]. Retorna { pk: gender }.
 * Usa cache por pk; só chama a visão nos que faltam. Em falha, devolve o que tem.
 */
async function classifyGenders(items) {
    const clean = (items || []).filter((x) => x && x.pk && x.url);
    if (!clean.length || !enabled()) return {};

    const pks = clean.map((x) => String(x.pk));
    const cached = await getCached(pks);
    const result = Object.assign({}, cached);

    const missing = clean.filter((x) => !(String(x.pk) in cached));
    if (!missing.length) return result;

    // Teto de segurança por request (evita custo absurdo num perfil gigante).
    const maxPerReq = Math.min(missing.length, parseInt(process.env.GENDER_VISION_MAX, 10) || 40);
    const toDo = missing.slice(0, maxPerReq);

    for (let i = 0; i < toDo.length; i += BATCH) {
        const chunk = toDo.slice(i, i + BATCH);
        try {
            const genders = await visionBatch(chunk.map((c) => c.url));
            const entries = [];
            chunk.forEach((c, j) => {
                const g = genders[j] || 'unknown';
                result[String(c.pk)] = g;
                entries.push({ pk: c.pk, gender: g, source: 'vision' });
            });
            await setCached(entries);
        } catch (e) {
            console.warn('⚠️ gender-vision chunk falhou:', e.message);
            // segue; os sem resposta ficam sem gênero (nome/heurística decide)
        }
    }
    return result;
}

module.exports = { classifyGenders, enabled, ensureSchema };
