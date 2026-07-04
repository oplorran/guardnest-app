/**
 * Higgsfield AI Integration Service
 * 
 * Uses direct API calls to Higgsfield platform.
 * Based on official Python SDK documentation patterns.
 */

const HIGGSFIELD_CREDENTIALS = process.env.HIGGSFIELD_API_KEY || '';
const BASE_URL = 'https://platform.higgsfield.ai';

function getCredentials() {
    if (!HIGGSFIELD_CREDENTIALS) {
        throw new Error('HIGGSFIELD_API_KEY environment variable not set. Format: KEY_ID:KEY_SECRET');
    }
    return HIGGSFIELD_CREDENTIALS;
}

/**
 * Make authenticated request to Higgsfield API
 */
async function apiRequest(endpoint, body) {
    const credentials = getCredentials();
    const url = endpoint.startsWith('/') ? `${BASE_URL}${endpoint}` : `${BASE_URL}/${endpoint}`;
    
    console.log(`[Higgsfield] POST ${url}`);
    
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Authorization': `Key ${credentials}`,
            'Content-Type': 'application/json',
            'User-Agent': 'zapspy-criativos/1.0'
        },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        const errorText = await response.text();
        console.error(`[Higgsfield] Error ${response.status}: ${errorText}`);
        
        if (response.status === 404) {
            throw new Error(`Endpoint não encontrado: ${endpoint}. Verifique se o modelo está correto.`);
        }
        if (response.status === 401 || response.status === 403) {
            throw new Error('🔑 Chave de API do Higgsfield inválida ou expirada.');
        }
        if (response.status === 429) {
            throw new Error('⏳ Limite de requisições excedido. Aguarde um momento.');
        }
        if (response.status >= 500) {
            throw new Error(`⚠️ Servidor do Higgsfield com erro (${response.status}). Tente novamente.`);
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
    const statusUrl = `${BASE_URL}/requests/${requestId}/status`;

    console.log(`[Higgsfield] Polling for completion: ${requestId}`);

    while (Date.now() - startTime < maxWaitMs) {
        const response = await fetch(statusUrl, {
            headers: {
                'Authorization': `Key ${credentials}`,
                'User-Agent': 'zapspy-criativos/1.0'
            }
        });

        if (!response.ok) {
            console.error(`[Higgsfield] Poll error: ${response.status}`);
            throw new Error(`Status check failed: ${response.status}`);
        }

        const status = await response.json();
        console.log(`[Higgsfield] Status: ${status.status}`);
        
        if (status.status === 'completed') {
            return status;
        }
        
        if (status.status === 'failed') {
            throw new Error(`Geração falhou: ${status.error || 'erro desconhecido'}`);
        }
        
        if (status.status === 'nsfw') {
            throw new Error('Conteúdo rejeitado pela moderação (NSFW). Reescreva o prompt.');
        }

        await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
    }

    throw new Error('Tempo limite excedido aguardando geração');
}

/**
 * Generate image using text-to-image model
 */
// Per-model config: endpoint path + how to build the request body.
// Different models expect different resolution/quality formats.
const IMAGE_MODELS = {
    // GPT Image 2 — best text rendering (matches manual generation). Uses 1k/2k/4k + quality.
    'gpt-image-2': {
        endpoint: 'openai/gpt-image-2/text-to-image',
        buildBody: (prompt, aspectRatio) => ({ prompt, aspect_ratio: aspectRatio, quality: 'high', resolution: '2k' })
    },
    // Seedream v4 — photorealistic, good text (documented fallback). Uses 1K/2K.
    'seedream': {
        endpoint: 'bytedance/seedream/v4/text-to-image',
        buildBody: (prompt, aspectRatio) => ({ prompt, aspect_ratio: aspectRatio, resolution: '2K' })
    },
    // Soul — Higgsfield's own model. Uses 720p/1080p.
    'soul': {
        endpoint: 'higgsfield-ai/soul/standard',
        buildBody: (prompt, aspectRatio) => ({ prompt, aspect_ratio: aspectRatio, resolution: '1080p' })
    },
    'flux': {
        endpoint: 'flux-pro/kontext/max/text-to-image',
        buildBody: (prompt, aspectRatio) => ({ prompt, aspect_ratio: aspectRatio, resolution: '1080p' })
    }
};

async function submitImageModel(cfg, prompt, aspectRatio) {
    const body = cfg.buildBody(prompt, aspectRatio);
    const submitResponse = await apiRequest(cfg.endpoint, body);
    console.log(`[Higgsfield] Submit response:`, JSON.stringify(submitResponse).slice(0, 300));

    const requestId = submitResponse.request_id;
    if (!requestId) {
        if (submitResponse.images && submitResponse.images[0]) {
            return { url: submitResponse.images[0].url, requestId: 'direct' };
        }
        throw new Error('Nenhum request_id retornado');
    }

    const result = await pollForCompletion(requestId);
    const imageUrl = result.images?.[0]?.url;
    if (!imageUrl) {
        console.error('[Higgsfield] Result:', JSON.stringify(result, null, 2));
        throw new Error('Nenhuma URL de imagem no resultado');
    }
    return { url: imageUrl, requestId };
}

async function generateImage({ prompt, model = 'gpt-image-2', aspectRatio = '9:16', resolution = '2k' }) {
    // Normalize model alias
    const key = (model === 'gpt_image_2') ? 'gpt-image-2'
        : (model === 'seedream-v4' || model === 'seedream-v4-5') ? 'seedream'
        : model;

    const primary = IMAGE_MODELS[key] || IMAGE_MODELS['gpt-image-2'];
    // Fallback chain: if GPT Image 2 path is unavailable (404), try Seedream then Soul.
    const fallbackKeys = key === 'gpt-image-2' ? ['seedream', 'soul'] : ['soul'];

    console.log(`[Higgsfield] Generating image with model ${key} via ${primary.endpoint}`);
    try {
        return await submitImageModel(primary, prompt, aspectRatio);
    } catch (error) {
        // Only fall back on "endpoint not found" (model unavailable via public API)
        const notFound = /não encontrado|404|Unavailable model/i.test(error.message || '');
        if (!notFound) throw error;

        for (const fbKey of fallbackKeys) {
            const fb = IMAGE_MODELS[fbKey];
            console.warn(`[Higgsfield] ${key} indisponível, tentando fallback ${fbKey} (${fb.endpoint})`);
            try {
                return await submitImageModel(fb, prompt, aspectRatio);
            } catch (fbErr) {
                const fbNotFound = /não encontrado|404|Unavailable model/i.test(fbErr.message || '');
                if (!fbNotFound) throw fbErr;
            }
        }
        throw error;
    }
}

/**
 * Generate video from image
 */
async function generateVideo({ imageUrl, prompt, model = 'seedance-2.0', duration = 15 }) {
    // Video endpoints (documented format: provider/model/variant/image-to-video)
    const modelEndpoints = {
        'seedance-2.0': 'bytedance/seedance/v1/pro/image-to-video',
        'seedance': 'bytedance/seedance/v1/pro/image-to-video',
        'dop-turbo': 'higgsfield-ai/dop/standard',
        'dop': 'higgsfield-ai/dop/standard'
    };

    const endpoint = modelEndpoints[model] || 'bytedance/seedance/v1/pro/image-to-video';

    console.log(`[Higgsfield] Generating video with ${model} via ${endpoint}`);

    try {
        // API expects image_url as a plain string
        const submitResponse = await apiRequest(endpoint, {
            prompt,
            image_url: imageUrl,
            duration: duration || 5
        });

        console.log(`[Higgsfield] Video submit response:`, JSON.stringify(submitResponse).slice(0, 300));

        const requestId = submitResponse.request_id;
        if (!requestId) {
            if (submitResponse.video?.url) {
                return { url: submitResponse.video.url, requestId: 'direct' };
            }
            throw new Error('Nenhum request_id retornado para vídeo');
        }

        // Poll with longer timeout for video (10 min)
        const result = await pollForCompletion(requestId, 600000, 5000);
        
        const videoUrl = result.video?.url;
        if (!videoUrl) {
            console.error('[Higgsfield] Video result:', JSON.stringify(result, null, 2));
            throw new Error('Nenhuma URL de vídeo no resultado');
        }

        console.log(`[Higgsfield] Video generated: ${videoUrl}`);
        return { url: videoUrl, requestId };

    } catch (error) {
        console.error('[Higgsfield] Video error:', error.message);
        throw error;
    }
}

/**
 * Generate full creative (image + video)
 */
async function generateCreative({ 
    imagePrompt, 
    videoPrompt, 
    imageModel = 'gpt-image-2', 
    videoModel = 'seedance-2.0',
    duration = 15 
}) {
    const imageResult = await generateImage({
        prompt: imagePrompt,
        model: imageModel,
        aspectRatio: '9:16',
        resolution: '1K'
    });

    const videoResult = await generateVideo({
        imageUrl: imageResult.url,
        prompt: videoPrompt,
        model: videoModel,
        duration
    });

    return {
        imageUrl: imageResult.url,
        videoUrl: videoResult.url
    };
}

function isConfigured() {
    return Boolean(HIGGSFIELD_CREDENTIALS);
}

/**
 * Diagnostic: try multiple candidate GPT Image 2 endpoints and report which one accepts the request.
 * Returns an array of { endpoint, status, ok, detail }.
 */
async function testGptEndpoints() {
    const credentials = getCredentials();
    // Broad catalog of candidate text-to-image endpoints to discover what's available on this account.
    const candidates = [
        'higgsfield-ai/soul/standard',
        'bytedance/seedream/v4/text-to-image',
        'bytedance/seedream/v4/5/text-to-image',
        'bytedance/seedream/v5/text-to-image',
        'flux-pro/kontext/max/text-to-image',
        'black-forest-labs/flux-2/text-to-image',
        'black-forest-labs/flux/text-to-image',
        'google/nano-banana/text-to-image',
        'google/nano-banana-2/text-to-image',
        'google/nano-banana-pro/text-to-image',
        'nano-banana-2/text-to-image',
        'ideogram/v3/text-to-image',
        'ideogram-ai/ideogram-v3/text-to-image',
        'recraft-ai/recraft-v3/text-to-image',
        'reve/text-to-image',
        'grok/image/text-to-image'
    ];

    const results = [];
    for (const endpoint of candidates) {
        const url = `${BASE_URL}/${endpoint}`;
        // Send minimal valid-ish body; 404 = missing, 422 = exists but params, 200/202 = works
        const body = { prompt: 'a simple red circle on white background', aspect_ratio: '1:1', resolution: '1080p' };
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: {
                    'Authorization': `Key ${credentials}`,
                    'Content-Type': 'application/json',
                    'User-Agent': 'zapspy-criativos/1.0'
                },
                body: JSON.stringify(body)
            });
            let detail = '';
            try { detail = (await response.text()).slice(0, 200); } catch (_) {}
            results.push({ endpoint, status: response.status, exists: response.status !== 404, detail });
        } catch (e) {
            results.push({ endpoint, status: 'error', exists: false, detail: e.message });
        }
    }
    return results;
}

function getAvailableModels() {
    return {
        image: [
            { id: 'soul', name: 'Higgsfield Soul', description: 'Modelo padrão, alta qualidade' },
            { id: 'flux', name: 'FLUX Pro', description: 'Rápido, estilo artístico' }
        ],
        video: [
            { id: 'seedance-2.0', name: 'Seedance 2.0', description: 'Melhor qualidade' },
            { id: 'dop-turbo', name: 'DoP Turbo', description: 'Mais rápido' }
        ]
    };
}

module.exports = {
    generateImage,
    generateVideo,
    generateCreative,
    isConfigured,
    getAvailableModels,
    testGptEndpoints
};
