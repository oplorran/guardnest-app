// ─────────────────────────────────────────────────────────────────────────────
// Video generation + image hosting — fal.ai (ByteDance Seedance 2.0)
//
// Mirrors the manual workflow (drop the avatar still into Seedance 2.0, paste the
// video prompt) so the admin panel can generate the final video automatically,
// with synchronized audio / lip-sync.
//
// Requires FAL_KEY. Optional overrides:
//   FAL_VIDEO_MODEL       (default: bytedance/seedance-2.0/image-to-video)
//   FAL_VIDEO_RESOLUTION  (default: 720p — set 1080p for max sharpness, higher cost)
//   FAL_VIDEO_BITRATE     (default: high — less compression / sharper than standard)
//   FAL_VIDEO_ASPECT      (default: auto — infer vertical/landscape from the image)
//
// fal.storage.upload is also used to host the GPT Image 2 still (Seedance needs a
// public image_url, and OpenAI only returns base64).
// ─────────────────────────────────────────────────────────────────────────────

const { logApiCall } = require('../lib/api-usage-log');

const VIDEO_ENDPOINT = process.env.FAL_VIDEO_MODEL || 'bytedance/seedance-2.0/image-to-video';
const RESOLUTION = process.env.FAL_VIDEO_RESOLUTION || '720p';
const BITRATE = process.env.FAL_VIDEO_BITRATE || 'high';
const ASPECT = process.env.FAL_VIDEO_ASPECT || 'auto';

let _fal = null;

function getClient() {
    if (_fal) return _fal;
    const { fal } = require('@fal-ai/client');
    const key = process.env.FAL_KEY;
    if (key) fal.config({ credentials: key });
    _fal = fal;
    return fal;
}

function isConfigured() {
    return !!process.env.FAL_KEY;
}

function requireKey() {
    if (!process.env.FAL_KEY) {
        const e = new Error('FAL_KEY não configurada no servidor.');
        e.code = 'not_configured';
        throw e;
    }
}

// Upload an image buffer to fal storage and return a public CDN URL.
async function uploadImage(buffer, mime = 'image/png') {
    requireKey();
    const fal = getClient();
    const blob = new Blob([buffer], { type: mime });
    const t0 = Date.now();
    let url;
    try {
        url = await fal.storage.upload(blob);
    } catch (e) {
        logApiCall({ provider: 'fal', operation: 'image_upload', ok: false, durationMs: Date.now() - t0, error: e && e.message });
        throw e;
    }
    if (!url) {
        logApiCall({ provider: 'fal', operation: 'image_upload', ok: false, durationMs: Date.now() - t0, error: 'no_url' });
        const e = new Error('Falha ao hospedar a imagem na fal.ai.');
        throw e;
    }
    logApiCall({ provider: 'fal', operation: 'image_upload', ok: true, durationMs: Date.now() - t0 });
    return url;
}

// Clamp a creative duration (e.g. "15", "30", "40") to Seedance's 4–15s window.
function normalizeDuration(duration) {
    if (duration == null || duration === 'auto') return 'auto';
    const n = parseInt(duration, 10);
    if (!Number.isFinite(n)) return 'auto';
    if (n < 4) return '4';
    if (n > 15) return '15';
    return String(n);
}

function buildVideoInput({ imageUrl, prompt, duration, resolution, aspectRatio, generateAudio }) {
    if (!imageUrl) {
        const e = new Error('URL da imagem base ausente.');
        e.code = 'no_image';
        throw e;
    }
    return {
        prompt: String(prompt || '').slice(0, 2000),
        image_url: imageUrl,
        resolution: resolution || RESOLUTION,
        duration: normalizeDuration(duration),
        aspect_ratio: aspectRatio || ASPECT,
        generate_audio: generateAudio !== false,
        bitrate_mode: BITRATE,
    };
}

// Submit a video job to the fal QUEUE (non-blocking). Returns { requestId }.
// The queue is used instead of a blocking request so a 2–10 min render never
// times out the HTTP connection (which previously lost the result AND the credits).
async function submitVideo(opts = {}) {
    requireKey();
    const fal = getClient();
    const input = buildVideoInput(opts);
    const t0 = Date.now();
    let res;
    try {
        res = await fal.queue.submit(VIDEO_ENDPOINT, { input });
    } catch (e) {
        logApiCall({ provider: 'fal', operation: 'video_submit', ok: false, durationMs: Date.now() - t0, error: e && e.message });
        throw e;
    }
    const requestId = res && (res.request_id || res.requestId);
    if (!requestId) {
        logApiCall({ provider: 'fal', operation: 'video_submit', ok: false, durationMs: Date.now() - t0, error: 'no_request_id' });
        const e = new Error('fal.ai não retornou o request_id.');
        e.detail = JSON.stringify(res).slice(0, 300);
        throw e;
    }
    logApiCall({ provider: 'fal', operation: 'video_submit', ok: true, durationMs: Date.now() - t0 });
    return { requestId };
}

// Poll a queued job. Returns { status, videoUrl?, position?, error? }.
// status ∈ IN_QUEUE | IN_PROGRESS | COMPLETED | (ERROR on failure).
async function videoStatus(requestId) {
    requireKey();
    if (!requestId) {
        const e = new Error('request_id ausente.');
        e.code = 'no_request_id';
        throw e;
    }
    const fal = getClient();
    const s = await fal.queue.status(VIDEO_ENDPOINT, { requestId });
    const status = s && s.status;
    const out = { status, position: s && s.queue_position };
    if (status === 'COMPLETED') {
        const result = await fal.queue.result(VIDEO_ENDPOINT, { requestId });
        const url = result && result.data && result.data.video && result.data.video.url;
        if (!url) {
            out.status = 'ERROR';
            out.error = 'fal.ai concluiu mas não retornou o vídeo.';
        } else {
            out.videoUrl = url;
        }
    }
    // Loga só estados TERMINAIS (não cada poll de fila) — representa o desfecho do render.
    if (out.status === 'COMPLETED') {
        logApiCall({ provider: 'fal', operation: 'video_generation', ok: true });
    } else if (out.status === 'ERROR') {
        logApiCall({ provider: 'fal', operation: 'video_generation', ok: false, error: out.error || 'render_error' });
    }
    return out;
}

module.exports = {
    uploadImage,
    submitVideo,
    videoStatus,
    isConfigured,
    RESOLUTION,
    BITRATE,
    VIDEO_ENDPOINT,
};
