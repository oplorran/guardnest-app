/**
 * Testa diferentes endpoints do Higgsfield para encontrar o correto
 */

require('dotenv').config();

const credentials = process.env.HIGGSFIELD_API_KEY;
const BASE_URL = 'https://platform.higgsfield.ai';

if (!credentials) {
    console.error('HIGGSFIELD_API_KEY não configurada');
    process.exit(1);
}

const endpoints = [
    'gpt_image_2',
    '/gpt_image_2',
    'openai/gpt-image-2',
    'openai/gpt-image-2/text-to-image',
    '/v1/text2image/gpt_image_2',
    'gpt-image-2',
    '/v1/images/gpt-image-2',
    'flux-pro/kontext/max/text-to-image',  // exemplo da doc que sabemos funcionar
];

async function testEndpoint(endpoint) {
    const url = endpoint.startsWith('/') ? `${BASE_URL}${endpoint}` : `${BASE_URL}/${endpoint}`;
    console.log(`\nTestando: ${url}`);
    
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Authorization': `Key ${credentials}`,
                'Content-Type': 'application/json',
                'User-Agent': 'zapspy-test/1.0'
            },
            body: JSON.stringify({
                prompt: 'A simple red dot',
                aspect_ratio: '1:1',
                resolution: '1k',
                quality: 'low'
            })
        });

        console.log(`  Status: ${response.status} ${response.statusText}`);
        
        if (response.status === 404) {
            console.log(`  ❌ Endpoint não encontrado`);
            return false;
        }
        
        if (response.status === 401 || response.status === 403) {
            console.log(`  ❌ Erro de autenticação`);
            return false;
        }
        
        if (response.ok || response.status === 202) {
            const data = await response.json();
            console.log(`  ✅ FUNCIONA! Response:`, JSON.stringify(data, null, 2).slice(0, 500));
            return true;
        }
        
        const text = await response.text();
        console.log(`  Resposta:`, text.slice(0, 300));
        return response.status < 500;
        
    } catch (error) {
        console.log(`  ❌ Erro: ${error.message}`);
        return false;
    }
}

async function main() {
    console.log('=== Testando endpoints Higgsfield ===');
    console.log(`Credenciais: ${credentials.slice(0, 20)}...`);
    
    for (const ep of endpoints) {
        const success = await testEndpoint(ep);
        if (success) {
            console.log(`\n🎉 Endpoint funcionando: ${ep}`);
            break;
        }
    }
}

main().catch(console.error);
