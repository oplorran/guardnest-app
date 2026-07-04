// ─────────────────────────────────────────────────────────────────────────────
// Image generation — OpenAI GPT Image 2 (text-to-image)
//
// Mirrors the manual workflow (paste the creative's image prompt into GPT Image 2)
// so the admin panel can generate the avatar still automatically.
//
// Requires OPENAI_API_KEY. Optional overrides:
//   OPENAI_IMAGE_MODEL   (default: gpt-image-2)
//   OPENAI_IMAGE_SIZE    (default: 1024x1536 — vertical/portrait for Meta ads)
//   OPENAI_IMAGE_QUALITY (default: high — best text rendering on printed shirts)
// ─────────────────────────────────────────────────────────────────────────────

const OPENAI_URL = 'https://api.openai.com/v1/images/generations';
const MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const SIZE = process.env.OPENAI_IMAGE_SIZE || '1024x1536';
const QUALITY = process.env.OPENAI_IMAGE_QUALITY || 'high';

function isConfigured() {
    return !!process.env.OPENAI_API_KEY;
}

// Generate a single still from a text prompt. Returns { buffer, b64, model }.
// GPT Image always returns base64 (no hosted URL), so callers must host it themselves.
async function generateImage({ prompt, size, quality } = {}) {
    const key = process.env.OPENAI_API_KEY;
    if (!key) {
        const e = new Error('OPENAI_API_KEY não configurada no servidor.');
        e.code = 'not_configured';
        throw e;
    }
    const text = String(prompt || '').trim();
    if (!text) {
        const e = new Error('Prompt de imagem vazio.');
        e.code = 'no_prompt';
        throw e;
    }

    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), 180000); // 3 min
    let r;
    try {
        r = await fetch(OPENAI_URL, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${key}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: MODEL,
                prompt: text.slice(0, 32000),
                size: size || SIZE,
                quality: quality || QUALITY,
                n: 1,
            }),
            signal: ctrl.signal,
        });
    } catch (err) {
        clearTimeout(tm);
        if (err && err.name === 'AbortError') {
            const e = new Error('OpenAI demorou demais para responder (timeout).');
            e.code = 'timeout';
            throw e;
        }
        throw err;
    }
    clearTimeout(tm);

    if (!r.ok) {
        const detail = (await r.text().catch(() => '')).slice(0, 500);
        const e = new Error(`OpenAI respondeu ${r.status}.`);
        e.status = r.status;
        e.detail = detail;
        throw e;
    }

    const data = await r.json().catch(() => null);
    const b64 = data && data.data && data.data[0] && data.data[0].b64_json;
    if (!b64) {
        const e = new Error('OpenAI não retornou imagem.');
        e.detail = JSON.stringify(data).slice(0, 300);
        throw e;
    }

    return { b64, buffer: Buffer.from(b64, 'base64'), model: MODEL };
}

module.exports = { generateImage, isConfigured, MODEL, SIZE, QUALITY };
