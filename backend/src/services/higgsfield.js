/**
 * Higgsfield AI Integration Service
 * 
 * Uses official @higgsfield/client SDK for image and video generation.
 */

const HIGGSFIELD_CREDENTIALS = process.env.HIGGSFIELD_API_KEY || '';

let higgsfieldClient = null;
let configDone = false;

async function getClient() {
    if (!HIGGSFIELD_CREDENTIALS) {
        throw new Error('HIGGSFIELD_API_KEY environment variable not set. Format: KEY_ID:KEY_SECRET');
    }
    
    if (!configDone) {
        const { config } = await import('@higgsfield/client/v2');
        config({ credentials: HIGGSFIELD_CREDENTIALS });
        configDone = true;
    }
    
    if (!higgsfieldClient) {
        const { higgsfield } = await import('@higgsfield/client/v2');
        higgsfieldClient = higgsfield;
    }
    
    return higgsfieldClient;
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
    const client = await getClient();
    
    // Map friendly model names to API endpoints (based on CLI model identifiers)
    // Format: model_id directly as endpoint (e.g., https://platform.higgsfield.ai/gpt_image_2)
    const modelEndpoints = {
        'gpt-image-2': 'gpt_image_2',
        'gpt_image_2': 'gpt_image_2',
        'seedream-v4': 'seedream_v4_5',
        'seedream': 'seedream_v4_5',
        'flux-pro': 'flux_kontext',
        'flux': 'flux_2',
        'flux-2': 'flux_2',
        'soul': 'higgsfield-ai/soul/standard'
    };

    const endpoint = modelEndpoints[model] || 'gpt_image_2';

    console.log(`[Higgsfield] Generating image with ${model} (${endpoint})...`);
    
    try {
        const jobSet = await client.subscribe(endpoint, {
            input: {
                prompt,
                aspect_ratio: aspectRatio,
                resolution,
                n: 1
            },
            withPolling: true
        });

        // Log full response for debugging
        console.log('[Higgsfield] Response status:', jobSet.status);
        
        // Check status (V2 API returns status string directly)
        if (jobSet.status === 'failed') {
            throw new Error('Geração falhou. Verifique se o prompt não viola as políticas de conteúdo.');
        }
        if (jobSet.status === 'nsfw') {
            throw new Error('Conteúdo rejeitado pela moderação (NSFW). Reescreva o prompt.');
        }
        if (jobSet.status !== 'completed') {
            console.error('[Higgsfield] Unexpected status:', JSON.stringify(jobSet, null, 2));
            throw new Error(`Job não completou. Status: ${jobSet.status || 'unknown'}`);
        }

        // V2 API returns images array directly on the response
        const imageUrl = jobSet.images?.[0]?.url 
            || jobSet.jobs?.[0]?.results?.raw?.url 
            || jobSet.jobs?.[0]?.results?.min?.url;

        if (!imageUrl) {
            console.error('[Higgsfield] JobSet result:', JSON.stringify(jobSet, null, 2));
            throw new Error('Nenhuma URL de imagem retornada');
        }

        console.log(`[Higgsfield] Image generated: ${imageUrl}`);

        return {
            url: imageUrl,
            requestId: jobSet.id
        };
    } catch (error) {
        console.error('[Higgsfield] Image generation error:', error);
        
        // Re-throw with friendlier messages
        if (error.message?.includes('AuthenticationError') || error.message?.includes('401') || error.message?.includes('403')) {
            throw new Error('🔑 Chave de API do Higgsfield inválida ou expirada. Verifique HIGGSFIELD_API_KEY no Railway.');
        }
        if (error.message?.includes('NotEnoughCredits') || error.message?.includes('credits')) {
            throw new Error('💳 Créditos insuficientes no Higgsfield. Recarregue sua conta.');
        }
        if (error.message?.includes('521') || error.message?.includes('522') || error.message?.includes('server')) {
            throw new Error('⚠️ Servidor do Higgsfield temporariamente indisponível. Tente novamente em alguns minutos.');
        }
        
        throw error;
    }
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
    const client = await getClient();
    
    // Map friendly model names to API endpoints (based on CLI model identifiers)
    const modelEndpoints = {
        'seedance-2.0': 'seedance_2',
        'seedance': 'seedance_2',
        'dop-turbo': 'dop_turbo',
        'dop': 'dop_turbo'
    };

    const endpoint = modelEndpoints[model] || 'seedance_2';

    console.log(`[Higgsfield] Generating video with ${model} (${endpoint})...`);

    try {
        const jobSet = await client.subscribe(endpoint, {
            input: {
                prompt,
                input_image: imageUrl,
                duration: duration || 5,
                aspect_ratio: '9:16'
            },
            withPolling: true
        });

        // Log full response for debugging
        console.log('[Higgsfield] Video response status:', jobSet.status);
        
        // Check status
        if (jobSet.status === 'failed') {
            throw new Error('Geração de vídeo falhou. Verifique se a imagem e o prompt são válidos.');
        }
        if (jobSet.status === 'nsfw') {
            throw new Error('Conteúdo de vídeo rejeitado pela moderação (NSFW).');
        }
        if (jobSet.status !== 'completed') {
            console.error('[Higgsfield] Video unexpected status:', JSON.stringify(jobSet, null, 2));
            throw new Error(`Job de vídeo não completou. Status: ${jobSet.status || 'unknown'}`);
        }

        // V2 API returns video object directly on the response
        const videoUrl = jobSet.video?.url 
            || jobSet.jobs?.[0]?.results?.raw?.url 
            || jobSet.jobs?.[0]?.results?.min?.url;

        if (!videoUrl) {
            console.error('[Higgsfield] Video JobSet result:', JSON.stringify(jobSet, null, 2));
            throw new Error('Nenhuma URL de vídeo retornada');
        }

        console.log(`[Higgsfield] Video generated: ${videoUrl}`);

        return {
            url: videoUrl,
            requestId: jobSet.id
        };
    } catch (error) {
        console.error('[Higgsfield] Video generation error:', error);
        
        if (error.message?.includes('AuthenticationError') || error.message?.includes('401') || error.message?.includes('403')) {
            throw new Error('🔑 Chave de API do Higgsfield inválida ou expirada.');
        }
        if (error.message?.includes('NotEnoughCredits') || error.message?.includes('credits')) {
            throw new Error('💳 Créditos insuficientes no Higgsfield.');
        }
        if (error.message?.includes('521') || error.message?.includes('522') || error.message?.includes('server')) {
            throw new Error('⚠️ Servidor do Higgsfield temporariamente indisponível.');
        }
        
        throw error;
    }
}

/**
 * Generate full creative (image + video) in one call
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
    return Boolean(HIGGSFIELD_CREDENTIALS);
}

/**
 * Get available models
 */
function getAvailableModels() {
    return {
        image: [
            { id: 'gpt-image-2', name: 'GPT Image 2', description: 'Alta qualidade, bom para UGC' },
            { id: 'seedream-v4', name: 'Seedream V4', description: 'ByteDance, fotorrealista' },
            { id: 'flux-pro', name: 'FLUX Pro', description: 'Rápido, estilo artístico' }
        ],
        video: [
            { id: 'seedance-2.0', name: 'Seedance 2.0', description: 'Melhor qualidade, mais lento' },
            { id: 'dop-turbo', name: 'DoP Turbo', description: 'Mais rápido, movimento cinematográfico' }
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
