/**
 * Script de teste para Higgsfield API
 * 
 * Execute com: node test-higgsfield.js
 */

require('dotenv').config();

const credentials = process.env.HIGGSFIELD_API_KEY;

console.log('=== Teste de Conexão Higgsfield ===\n');

if (!credentials) {
    console.error('❌ HIGGSFIELD_API_KEY não configurada!');
    console.log('Configure no arquivo .env ou variável de ambiente.');
    console.log('Formato esperado: KEY_ID:KEY_SECRET');
    process.exit(1);
}

console.log('✅ HIGGSFIELD_API_KEY encontrada');
console.log(`   Formato: ${credentials.includes(':') ? 'KEY_ID:KEY_SECRET' : 'Formato desconhecido'}`);
console.log(`   Tamanho: ${credentials.length} caracteres\n`);

async function testSDK() {
    try {
        console.log('📦 Testando SDK @higgsfield/client...\n');
        
        const { config, higgsfield } = await import('@higgsfield/client/v2');
        
        config({ credentials });
        console.log('✅ SDK configurado com sucesso\n');
        
        console.log('🔍 Tentando gerar imagem de teste...');
        console.log('   Endpoint: openai/gpt-image-2/text-to-image');
        console.log('   Prompt: "A simple red circle on white background"\n');
        
        const jobSet = await higgsfield.subscribe('openai/gpt-image-2/text-to-image', {
            input: {
                prompt: 'A simple red circle on white background',
                aspect_ratio: '1:1',
                resolution: '1K',
                n: 1
            },
            withPolling: true
        });

        console.log('\n=== Resultado ===');
        console.log('Status:', jobSet.isCompleted ? '✅ Completado' : '❌ Não completou');
        console.log('JobSet ID:', jobSet.id);
        
        if (jobSet.isCompleted) {
            const url = jobSet.jobs?.[0]?.results?.raw?.url;
            console.log('Image URL:', url || 'Não encontrada');
        } else {
            console.log('Status detalhado:', JSON.stringify(jobSet, null, 2));
        }
        
    } catch (error) {
        console.error('\n❌ Erro ao testar SDK:');
        console.error('   Mensagem:', error.message);
        console.error('   Stack:', error.stack);
        
        if (error.message?.includes('521') || error.message?.includes('522')) {
            console.log('\n💡 Dica: Erro 521/522 indica servidor offline ou endpoint incorreto.');
        }
        if (error.message?.includes('401') || error.message?.includes('403')) {
            console.log('\n💡 Dica: Erro 401/403 indica credenciais inválidas.');
        }
        if (error.message?.includes('404')) {
            console.log('\n💡 Dica: Erro 404 indica endpoint não encontrado. O modelo pode ter outro nome.');
        }
    }
}

async function testDirectAPI() {
    try {
        console.log('\n📡 Testando API direta...\n');
        
        const response = await fetch('https://platform.higgsfield.ai/higgsfield-ai/soul/standard', {
            method: 'POST',
            headers: {
                'Authorization': `Key ${credentials}`,
                'Content-Type': 'application/json',
                'User-Agent': 'zapspy-test/1.0'
            },
            body: JSON.stringify({
                prompt: 'A simple red circle on white background',
                aspect_ratio: '1:1',
                resolution: '720p'
            })
        });

        console.log('Response status:', response.status);
        const text = await response.text();
        console.log('Response body:', text.slice(0, 500));
        
    } catch (error) {
        console.error('❌ Erro na API direta:', error.message);
    }
}

// Executar testes
(async () => {
    await testSDK();
    await testDirectAPI();
})();
