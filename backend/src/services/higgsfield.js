/**
 * Higgsfield AI Integration Service
 * 
 * Provides image generation (GPT Image 2, Seedream, FLUX) and
 * video generation (Seedance 2.0, DoP) via Higgsfield's unified API.
 */

const HIGGSFIELD_API_KEY = process.env.HIGGSFIELD_API_KEY || '';

// Parse credentials (format: KEY_ID:KEY_SECRET)
function getCredentials() {
    if (!HIGGSFIELD_API_KEY) {
        throw new Error('HIGGSFIELD_API_KEY environment variable not set');
    }
    return HIGGSFIELD_API_KEY;
}

// Base API URL
const API_BASE = 'https://api.higgsfield.ai';

/**
 * Make authenticated request to Higgsfield API
 */
async function apiRequest(endpoint, body, method = 'POST') {
    const credentials = getCredentials();
    
    const response = await fetch(`${API_BASE}${endpoint}`, {
        method,
        headers: {
            'Authorization': `Key ${credentials}`,
            'Content-Type': 'application/json',
            'User-Agent': 'zapspy-criativos/1.0'
        },
        body: method !== 'GET' ? JSON.stringify(body) : undefined
    });

    if (!response.ok) {
        const errorText = await response.text();
        // Friendly error messages for common issues
        if (response.status === 521 || response.status === 522 || response.status === 523 || response.status === 524) {
            throw new Error(`⚠️ Servidor do Higgsfield está temporariamente offline (erro ${response.status}). Tente novamente em alguns minutos ou use o painel do Higgsfield diretamente.`);
        }
        if (response.status === 401 || response.status === 403) {
            throw new Error(`🔑 Chave de API do Higgsfield inválida ou expirada. Verifique HIGGSFIELD_API_KEY no Railway.`);
        }
        if (response.status === 429) {
            throw new Error(`⏳ Limite de requisições do Higgsfield excedido. Aguarde um momento e tente novamente.`);
        }
        throw new Error(`Higgsfield API error ${response.status}: ${errorText}`);
    }

    return response.json();
}

/**
 * Poll for job completion
 */
async function pollForCompletion(requestId, maxWaitMs = 300000, pollIntervalMs = 3000) {
    const credentials = getCredentials();
    const startTime = Date.now();

    while (Date.now() - startTime < maxWaitMs) {
        const response = await fetch(`${API_BASE}/requests/${requestId}/status`, {
            headers: {
                'Authorization': `Key ${credentials}`,
                'User-Agent': 'zapspy-criativos/1.0'
            }
        });

        if (!response.ok) {
            throw new Error(`Status check failed: ${response.status}`);
        }

        const status = await response.json();
        
        if (status.status === 'completed' || status.state === 'completed') {
            return status;
        }
        
        if (status.status === 'failed' || status.state === 'failed') {
            throw new Error(`Job failed: ${status.error || status.message || 'Unknown error'}`);
        }

        // Wait before next poll
        await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
    }

    throw new Error('Job timed out waiting for completion');
}

/**
 * Generate image using text-to-image model
 * 
 * @param {Object} options
 * @param {string} options.prompt - Image generation prompt
 * @param {string} options.model - Model to use: 'gpt-image-2', 'seedream-v4', 'flux-pro', etc.
 * @param {string} options.aspectRatio - Aspect ratio: '9:16', '16:9', '1:1', etc.
 * @param {string} options.resolution - Resolution: '1K', '2K', '4K'
 * @returns {Promise<{url: string, requestId: string}>}
 */
async function generateImage({ prompt, model = 'gpt-image-2', aspectRatio = '9:16', resolution = '1K' }) {
    // Map friendly model names to API endpoints
    const modelEndpoints = {
        'gpt-image-2': '/v1/images/gpt-image-2',
        'seedream-v4': '/v1/images/bytedance/seedream/v4',
        'seedream': '/v1/images/bytedance/seedream/v4',
        'flux-pro': '/v1/images/flux-pro',
        'flux': '/v1/images/flux-pro'
    };

    const endpoint = modelEndpoints[model] || modelEndpoints['gpt-image-2'];

    console.log(`[Higgsfield] Generating image with ${model}...`);
    
    const submitResponse = await apiRequest(endpoint, {
        prompt,
        aspect_ratio: aspectRatio,
        resolution,
        n: 1
    });

    const requestId = submitResponse.request_id || submitResponse.id;
    if (!requestId) {
        // Some endpoints return the result directly
        if (submitResponse.images && submitResponse.images[0]) {
            return {
                url: submitResponse.images[0].url,
                requestId: 'direct'
            };
        }
        throw new Error('No request ID returned from image generation');
    }

    console.log(`[Higgsfield] Image job submitted: ${requestId}`);

    // Poll for completion
    const result = await pollForCompletion(requestId);
    
    const imageUrl = result.output?.images?.[0]?.url 
        || result.images?.[0]?.url 
        || result.result?.images?.[0]?.url
        || result.output?.url;

    if (!imageUrl) {
        throw new Error('No image URL in completed result');
    }

    console.log(`[Higgsfield] Image generated: ${imageUrl}`);

    return {
        url: imageUrl,
        requestId
    };
}

/**
 * Generate video from image using image-to-video model
 * 
 * @param {Object} options
 * @param {string} options.imageUrl - URL of the source image
 * @param {string} options.prompt - Video generation prompt
 * @param {string} options.model - Model: 'seedance-2.0', 'dop-turbo', etc.
 * @param {number} options.duration - Duration in seconds (5, 10, 15)
 * @returns {Promise<{url: string, requestId: string}>}
 */
async function generateVideo({ imageUrl, prompt, model = 'seedance-2.0', duration = 15 }) {
    // Map friendly model names to API endpoints
    const modelEndpoints = {
        'seedance-2.0': '/v1/image2video/seedance',
        'seedance': '/v1/image2video/seedance',
        'dop-turbo': '/v1/image2video/dop',
        'dop': '/v1/image2video/dop'
    };

    const endpoint = modelEndpoints[model] || modelEndpoints['seedance-2.0'];

    console.log(`[Higgsfield] Generating video with ${model}...`);

    const submitResponse = await apiRequest(endpoint, {
        model: model.includes('turbo') ? 'dop-turbo' : model,
        prompt,
        input_images: [{
            type: 'image_url',
            image_url: imageUrl
        }],
        duration,
        resolution: '1080p',
        fps: 30
    });

    const requestId = submitResponse.request_id || submitResponse.id;
    if (!requestId) {
        // Some endpoints return the result directly
        if (submitResponse.video?.url) {
            return {
                url: submitResponse.video.url,
                requestId: 'direct'
            };
        }
        throw new Error('No request ID returned from video generation');
    }

    console.log(`[Higgsfield] Video job submitted: ${requestId}`);

    // Poll for completion (videos take longer)
    const result = await pollForCompletion(requestId, 600000, 5000); // 10 min timeout, 5s interval

    const videoUrl = result.output?.video?.url 
        || result.video?.url 
        || result.result?.video?.url
        || result.output?.url;

    if (!videoUrl) {
        throw new Error('No video URL in completed result');
    }

    console.log(`[Higgsfield] Video generated: ${videoUrl}`);

    return {
        url: videoUrl,
        requestId
    };
}

/**
 * Generate full creative (image + video) in one call
 * 
 * @param {Object} options
 * @param {string} options.imagePrompt - Prompt for image generation
 * @param {string} options.videoPrompt - Prompt for video generation
 * @param {string} options.imageModel - Image model to use
 * @param {string} options.videoModel - Video model to use
 * @param {number} options.duration - Video duration in seconds
 * @returns {Promise<{imageUrl: string, videoUrl: string}>}
 */
async function generateCreative({ 
    imagePrompt, 
    videoPrompt, 
    imageModel = 'gpt-image-2', 
    videoModel = 'seedance-2.0',
    duration = 15 
}) {
    // Step 1: Generate image
    const imageResult = await generateImage({
        prompt: imagePrompt,
        model: imageModel,
        aspectRatio: '9:16',
        resolution: '1K'
    });

    // Step 2: Generate video from the image
    const videoResult = await generateVideo({
        imageUrl: imageResult.url,
        prompt: videoPrompt,
        model: videoModel,
        duration
    });

    return {
        imageUrl: imageResult.url,
        videoUrl: videoResult.url,
        imageRequestId: imageResult.requestId,
        videoRequestId: videoResult.requestId
    };
}

/**
 * Check if Higgsfield API is configured
 */
function isConfigured() {
    return Boolean(HIGGSFIELD_API_KEY);
}

/**
 * Get available models
 */
function getAvailableModels() {
    return {
        image: [
            { id: 'gpt-image-2', name: 'GPT Image 2', description: 'High quality, good for UGC style' },
            { id: 'seedream-v4', name: 'Seedream V4', description: 'ByteDance model, photorealistic' },
            { id: 'flux-pro', name: 'FLUX Pro', description: 'Fast, artistic style' }
        ],
        video: [
            { id: 'seedance-2.0', name: 'Seedance 2.0', description: 'Best quality, slower' },
            { id: 'dop-turbo', name: 'DoP Turbo', description: 'Faster, cinematic motion' }
        ]
    };
}

module.exports = {
    generateImage,
    generateVideo,
    generateCreative,
    isConfigured,
    getAvailableModels
};
