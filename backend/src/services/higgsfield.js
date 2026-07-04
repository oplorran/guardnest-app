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
// Verified against this account's cloud.higgsfield.ai API (GPT Image 2/Seedream/Nano
// are NOT on the developer API — only Soul family + Flux Kontext Max are available).
const IMAGE_MODELS = {
    // Flux Kontext Max — BEST text rendering available on the API (matches shirt text well).
    'flux': {
        endpoint: 'flux-pro/kontext/max/text-to-image',
        buildBody: (prompt, aspectRatio) => ({ prompt, aspect_ratio: aspectRatio, resolution: '1080p' })
    },
    // Soul V2 — newer Higgsfield model, better aesthetics than Soul v1.
    'soul-v2': {
        endpoint: 'higgsfield-ai/soul/v2/standard',
        buildBody: (prompt, aspectRatio) => ({ prompt, aspect_ratio: aspectRatio, resolution: '1080p' })
    },
    // Soul v1 — original model (weaker text rendering).
    'soul': {
        endpoint: 'higgsfield-ai/soul/standard',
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

async function generateImage({ prompt, model = 'flux', aspectRatio = '9:16', resolution = '1080p' }) {
    // Normalize model aliases. GPT Image 2 / Seedream aren't on the API → map to Flux (best text).
    const key = (model === 'gpt-image-2' || model === 'gpt_image_2' || model === 'seedream' || model === 'seedream-v4') ? 'flux'
        : (model === 'soul-v2' || model === 'soul_v2') ? 'soul-v2'
        : (model === 'flux' || model === 'flux-pro') ? 'flux'
        : model;

    const primary = IMAGE_MODELS[key] || IMAGE_MODELS['flux'];
    // Fallback chain if primary is unavailable.
    const fallbackKeys = key === 'flux' ? ['soul-v2', 'soul'] : key === 'soul-v2' ? ['flux', 'soul'] : ['flux'];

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
    // Candidates based on the models actually shown in this account's cloud dashboard:
    // Higgsfield Soul, Soul V2 Standard, Flux Kontext Max, Soul Character/Cinema/Reference.
    const candidates = [
        'higgsfield-ai/soul/standard',
        'higgsfield-ai/soul/v2-standard',
        'higgsfield-ai/soul/v2/standard',
        'higgsfield-ai/soul-v2/standard',
        'higgsfield-ai/soul/character',
        'higgsfield-ai/soul/cinema',
        'higgsfield-ai/soul/reference',
        'flux-pro/kontext/max/text-to-image',
        'flux/kontext/max/text-to-image',
        'flux-kontext/max/text-to-image',
        'black-forest-labs/flux-kontext-max/text-to-image',
        'higgsfield-ai/flux-kontext/max',
        'higgsfield-ai/popcorn/auto'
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

/**
 * Diagnostic: try candidate image-to-video endpoints to see which are available on this account.
 */
async function testVideoEndpoints() {
    const credentials = getCredentials();
    // Dashboard shows DoP Lite/Standard/Turbo. Also probe Seedance/Kling in case they're enabled.
    const candidates = [
        'higgsfield-ai/dop/standard',
        'higgsfield-ai/dop/lite',
        'higgsfield-ai/dop/turbo',
        'higgsfield-ai/dop/preview',
        'bytedance/seedance/v1/pro/image-to-video',
        'bytedance/seedance/v2/image-to-video',
        'bytedance/seedance/2.0/image-to-video',
        'bytedance/seedance/v2/pro/image-to-video',
        'kling-video/v2.1/pro/image-to-video',
        'kling-video/v3/pro/image-to-video'
    ];

    const results = [];
    for (const endpoint of candidates) {
        const url = `${BASE_URL}/${endpoint}`;
        // Minimal body; 404 = missing, 422 = exists but params wrong, 200/202 = works
        const body = {
            prompt: 'the person looks at the camera and speaks',
            image_url: 'https://d3u0tzju9qaucj.cloudfront.net/6e1bc92f-3b31-49bf-9316-2436dd09dfb6/f4d39032-22a8-43de-8c3e-8cc019d50161.png',
            duration: 5
        };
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
            try { detail = (await response.text()).slice(0, 250); } catch (_) {}
            results.push({ endpoint, status: response.status, exists: response.status !== 404, detail });
        } catch (e) {
            results.push({ endpoint, status: 'error', exists: false, detail: e.message });
        }
    }
    return results;
}

module.exports = {
    generateImage,
    generateVideo,
    generateCreative,
    isConfigured,
    getAvailableModels,
    testGptEndpoints,
    testVideoEndpoints
};
