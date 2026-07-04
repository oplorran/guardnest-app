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
    const url = await fal.storage.upload(blob);
    if (!url) {
        const e = new Error('Falha ao hospedar a imagem na fal.ai.');
        throw e;
    }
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

// Generate a video from a hosted image + motion prompt. Returns { videoUrl, requestId }.
async function generateVideo({ imageUrl, prompt, duration, resolution, aspectRatio, generateAudio } = {}) {
    requireKey();
    const fal = getClient();
    if (!imageUrl) {
        const e = new Error('URL da imagem base ausente.');
        e.code = 'no_image';
        throw e;
    }

    const input = {
        prompt: String(prompt || '').slice(0, 2000),
        image_url: imageUrl,
        resolution: resolution || RESOLUTION,
        duration: normalizeDuration(duration),
        aspect_ratio: aspectRatio || ASPECT,
        generate_audio: generateAudio !== false,
        bitrate_mode: BITRATE,
    };

    const result = await fal.subscribe(VIDEO_ENDPOINT, { input });
    const video = result && result.data && result.data.video;
    const url = video && video.url;
    if (!url) {
        const e = new Error('fal.ai não retornou o vídeo.');
        e.detail = JSON.stringify(result && result.data).slice(0, 300);
        throw e;
    }
    return { videoUrl: url, requestId: result.requestId };
}

module.exports = { uploadImage, generateVideo, isConfigured, RESOLUTION, BITRATE, VIDEO_ENDPOINT };
