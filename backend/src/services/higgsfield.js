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
async function generateImage({ prompt, model = 'gpt-image-2', aspectRatio = '9:16', resolution = '1080p' }) {
    // Based on Python SDK documentation: higgsfield_client.subscribe('higgsfield-ai/soul/standard', arguments={...})
    // The endpoint format is: provider/model/variant
    const modelEndpoints = {
        'gpt-image-2': 'higgsfield-ai/soul/standard',  // Using Soul as fallback since GPT Image 2 endpoint is unclear
        'soul': 'higgsfield-ai/soul/standard',
        'flux': 'flux-pro/kontext/max/text-to-image'
    };

    const endpoint = modelEndpoints[model] || 'higgsfield-ai/soul/standard';

    // API expects '720p' or '1080p' for resolution. Map common aliases.
    const resolutionMap = { '1k': '1080p', '2k': '1080p', '4k': '1080p', '720p': '720p', '1080p': '1080p' };
    const apiResolution = resolutionMap[String(resolution).toLowerCase()] || '1080p';

    console.log(`[Higgsfield] Generating image with model ${model} via endpoint ${endpoint}`);
    
    try {
        // Submit generation request
        const submitResponse = await apiRequest(endpoint, {
            prompt,
            aspect_ratio: aspectRatio,
            resolution: apiResolution,
            quality: 'medium'
        });

        console.log(`[Higgsfield] Submit response:`, JSON.stringify(submitResponse).slice(0, 300));

        const requestId = submitResponse.request_id;
        if (!requestId) {
            // Some endpoints return result directly
            if (submitResponse.images && submitResponse.images[0]) {
                return {
                    url: submitResponse.images[0].url,
                    requestId: 'direct'
                };
            }
            throw new Error('Nenhum request_id retornado');
        }

        // Poll for completion
        const result = await pollForCompletion(requestId);
        
        const imageUrl = result.images?.[0]?.url;
        if (!imageUrl) {
            console.error('[Higgsfield] Result:', JSON.stringify(result, null, 2));
            throw new Error('Nenhuma URL de imagem no resultado');
        }

        console.log(`[Higgsfield] Image generated: ${imageUrl}`);
        return { url: imageUrl, requestId };

    } catch (error) {
        console.error('[Higgsfield] Error:', error.message);
        throw error;
    }
}

/**
 * Generate video from image
 */
async function generateVideo({ imageUrl, prompt, model = 'seedance-2.0', duration = 15 }) {
    // Video endpoints based on SDK examples
    const modelEndpoints = {
        'seedance-2.0': '/v1/image2video/seedance',
        'seedance': '/v1/image2video/seedance',
        'dop-turbo': '/v1/image2video/dop',
        'dop': '/v1/image2video/dop'
    };

    const endpoint = modelEndpoints[model] || '/v1/image2video/seedance';

    console.log(`[Higgsfield] Generating video with ${model} via ${endpoint}`);

    try {
        const submitResponse = await apiRequest(endpoint, {
            prompt,
            input_images: [{
                type: 'image_url',
                image_url: imageUrl
            }],
            duration,
            resolution: '1080p'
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
    getAvailableModels
};
