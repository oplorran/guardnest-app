/**
 * Diagnóstico: descobrir URLs de pagamento capturadas
 */
require('dotenv').config();
const pool = require('./src/db');

async function main() {
    console.log('Buscando URLs de pagamento capturadas...\n');
    
    // Buscar eventos payment_payload recentes
    const res = await pool.query(`
        SELECT 
            event_data->>'url' AS payment_url,
            COUNT(*) AS count,
            MAX(created_at) AS last_seen
        FROM checkout_analytics
        WHERE event_type = 'payment_payload'
            AND event_data->>'url' IS NOT NULL
            AND created_at > now() - interval '30 days'
        GROUP BY event_data->>'url'
        ORDER BY count DESC
        LIMIT 20
    `);
    
    console.log('=== URLs de Pagamento Capturadas ===\n');
    for (const row of res.rows) {
        console.log(`URL: ${row.payment_url}`);
        console.log(`  Vezes usada: ${row.count}`);
        console.log(`  Última vez: ${new Date(row.last_seen).toISOString()}`);
        console.log('');
    }
    
    // Buscar exemplo de payload completo
    console.log('\n=== Exemplo de Payload Completo ===\n');
    const example = await pool.query(`
        SELECT 
            session_id,
            email,
            event_data
        FROM checkout_analytics
        WHERE event_type = 'payment_payload'
            AND event_data->>'foundCard' = 'true'
            AND created_at > now() - interval '7 days'
        ORDER BY created_at DESC
        LIMIT 1
    `);
    
    if (example.rows[0]) {
        const e = example.rows[0];
        console.log(`Session: ${e.session_id}`);
        console.log(`Email: ${e.email}`);
        console.log(`Dados capturados:`);
        console.log(JSON.stringify(e.event_data, null, 2));
    } else {
        console.log('Nenhum payload com cartão encontrado nos últimos 7 dias.');
    }
    
    // Buscar form_data de uma sessão aprovada
    console.log('\n=== Form Data de Sessão Aprovada ===\n');
    const approved = await pool.query(`
        SELECT 
            session_id,
            email,
            card_brand,
            card_bin,
            card_last4,
            form_data,
            page_url
        FROM checkout_sessions
        WHERE sale_is_approved = true
            AND form_data IS NOT NULL
            AND jsonb_typeof(form_data) = 'object'
            AND form_data != '{}'::jsonb
        ORDER BY created_at DESC
        LIMIT 1
    `);
    
    if (approved.rows[0]) {
        const a = approved.rows[0];
        console.log(`Session: ${a.session_id}`);
        console.log(`Email: ${a.email}`);
        console.log(`Cartão: ${a.card_brand} ${a.card_bin}...${a.card_last4}`);
        console.log(`Page URL: ${a.page_url}`);
        console.log(`Form Data (campos):`);
        const fd = a.form_data;
        for (const [key, val] of Object.entries(fd)) {
            console.log(`  ${key}: type=${val.type}, value=${val.value ? val.value.substring(0, 20) + '...' : '(empty)'}`);
        }
    } else {
        console.log('Nenhuma sessão aprovada com form_data encontrada.');
    }
    
    process.exit(0);
}

main().catch(err => {
    console.error('Erro:', err);
    process.exit(1);
});
