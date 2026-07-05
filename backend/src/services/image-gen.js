// ─────────────────────────────────────────────────────────────────────────────
// Image generation — OpenAI GPT Image 2 (text-to-image)
//
// Mirrors the manual workflow (paste the creative's image prompt into GPT Image 2)
// so the admin panel can generate the avatar still automatically.
//
// Requires OPENAI_API_KEY. Optional overrides:
//   OPENAI_IMAGE_MODEL   (default: gpt-image-2)
//   OPENAI_IMAGE_SIZE    (default: 720x1280 — true 9:16 vertical for Meta ads,
//                         matches the 720p Seedance video output)
//   OPENAI_IMAGE_QUALITY (default: high — best text rendering on printed shirts)
// ─────────────────────────────────────────────────────────────────────────────

const { logApiCall } = require('../lib/api-usage-log');

const OPENAI_URL = 'https://api.openai.com/v1/images/generations';
const MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const SIZE = process.env.OPENAI_IMAGE_SIZE || '720x1280';
const QUALITY = process.env.OPENAI_IMAGE_QUALITY || 'high';
// Safe portrait size accepted by both gpt-image-2 and gpt-image-1, used if the
// requested (arbitrary) size is rejected.
const FALLBACK_SIZE = '1024x1536';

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

    const wantedSize = size || SIZE;
    const wantedQuality = quality || QUALITY;

    // One request attempt. Returns { ok, status, data|detail }.
    const attempt = async (reqSize) => {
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
                    size: reqSize,
                    quality: wantedQuality,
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
            return { ok: false, status: r.status, detail: (await r.text().catch(() => '')).slice(0, 500) };
        }
        return { ok: true, data: await r.json().catch(() => null) };
    };

    const t0 = Date.now();
    let res = await attempt(wantedSize);
    // If the (possibly arbitrary) size was rejected, retry once with a safe size.
    if (!res.ok && res.status === 400 && wantedSize !== FALLBACK_SIZE) {
        res = await attempt(FALLBACK_SIZE);
    }
    if (!res.ok) {
        logApiCall({ provider: 'openai', operation: 'image_generation', ok: false, statusCode: res.status, durationMs: Date.now() - t0, error: `http_${res.status}` });
        const e = new Error(`OpenAI respondeu ${res.status}.`);
        e.status = res.status;
        e.detail = res.detail;
        throw e;
    }

    const data = res.data;
    const b64 = data && data.data && data.data[0] && data.data[0].b64_json;
    if (!b64) {
        logApiCall({ provider: 'openai', operation: 'image_generation', ok: false, statusCode: 200, durationMs: Date.now() - t0, error: 'no_image' });
        const e = new Error('OpenAI não retornou imagem.');
        e.detail = JSON.stringify(data).slice(0, 300);
        throw e;
    }

    logApiCall({ provider: 'openai', operation: 'image_generation', ok: true, statusCode: 200, durationMs: Date.now() - t0 });
    return { b64, buffer: Buffer.from(b64, 'base64'), model: MODEL };
}

module.exports = { generateImage, isConfigured, MODEL, SIZE, QUALITY };
