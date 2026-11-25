/**
 * Relatório CAPI Purchase — comprovação de disparos
 * Uso: node backend/_scripts/relatorio-capi.js [dias]
 * Default: últimos 7 dias
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const DIAS = parseInt(process.argv[2]) || 7;

(async () => {
    // 1) Buscar logs CAPI com dados enriquecidos
    const r = await pool.query(`
        SELECT
            c.transaction_id,
            c.email,
            c.product,
            c.value,
            c.currency,
            c.pixel_id,
            c.pixel_name,
            c.capi_success,
            c.fb_events_received,
            c.match_method,
            c.event_source_url,
            c.funnel_language,
            c.funnel_source,
            c.has_fbc,
            c.has_fbp,
            c.has_ip,
            c.created_at AS capi_sent_at,
            t.created_at AS sale_at,
            t.visitor_id
        FROM capi_purchase_logs c
        LEFT JOIN transactions t ON c.transaction_id = t.transaction_id
        WHERE c.created_at >= NOW() - INTERVAL '${DIAS} days'
        ORDER BY c.created_at DESC
    `);

    // 2) A event_source_url já está salva no capi_purchase_logs pelo catch-up
    //    (ele resolve via funnel_events no momento do envio). Não precisa buscar de novo.

    // 3) Buscar domínios de afiliados
    const affRows = await pool.query(`SELECT host, pixel_id, email FROM afiliado_dominio WHERE status = 'ativo'`);
    const affDomains = new Map(affRows.rows.map(a => [a.host, { pixel: a.pixel_id, email: a.email }]));

    // 4) Montar relatório
    const lines = [];
    const now = new Date();
    lines.push(`# Relatório CAPI Purchase`);
    lines.push(`Gerado em: ${now.toISOString().replace('T', ' ').substring(0, 19)} UTC`);
    lines.push(`Período: últimos ${DIAS} dias`);
    lines.push(`Total de registros: ${r.rows.length}`);
    lines.push('');

    let successCount = 0;
    let failCount = 0;
    let skipCount = 0;
    let affCount = 0;
    let totalValue = 0;

    const tableRows = [];

    for (const row of r.rows) {
        const pageUrl = row.event_source_url || '-';
        let host = '-';
        try { host = new URL(pageUrl).hostname; } catch (_) {}

        const isAff = affDomains.has(host);
        const affInfo = affDomains.get(host);
        const affTag = isAff ? `🏷️ AFILIADO (${affInfo.email?.split('@')[0] || host})` : '🔵 DIRETO';

        if (row.capi_success) successCount++;
        else if (row.match_method?.startsWith('skipped')) skipCount++;
        else failCount++;
        if (isAff) affCount++;
        if (row.capi_success && row.value) totalValue += parseFloat(row.value);

        tableRows.push({
            tx: row.transaction_id,
            email: row.email || '-',
            product: (row.product || '-').substring(0, 35),
            value: row.value ? `${row.currency || 'USD'} ${row.value}` : '-',
            status: row.capi_success ? '✅ ENVIADO' : row.match_method?.startsWith('skipped') ? `⏭️ ${row.match_method}` : '❌ FALHOU',
            eventsReceived: row.fb_events_received || 0,
            pixel: row.pixel_id || '-',
            pixelName: (row.pixel_name || '-').substring(0, 30),
            origin: host,
            fullUrl: pageUrl.substring(0, 80),
            tag: affTag,
            fbc: row.has_fbc ? '✅' : '❌',
            fbp: row.has_fbp ? '✅' : '❌',
            ip: row.has_ip ? '✅' : '❌',
            match: row.match_method || '-',
            saleAt: row.sale_at ? row.sale_at.toISOString().replace('T', ' ').substring(0, 19) : '-',
            capiAt: row.capi_sent_at ? row.capi_sent_at.toISOString().replace('T', ' ').substring(0, 19) : '-',
        });
    }

    // Resumo
    lines.push('## Resumo');
    lines.push('');
    lines.push(`| Métrica | Valor |`);
    lines.push(`|---------|-------|`);
    lines.push(`| ✅ Enviados com sucesso | ${successCount} |`);
    lines.push(`| ❌ Falharam | ${failCount} |`);
    lines.push(`| ⏭️ Pulados (orgânico/crédito) | ${skipCount} |`);
    lines.push(`| 🏷️ Vendas de afiliado | ${affCount} |`);
    lines.push(`| 🔵 Vendas diretas | ${successCount + failCount - affCount} |`);
    lines.push(`| 💰 Valor total (enviados) | USD ${totalValue.toFixed(2)} |`);
    lines.push('');

    // Tabela detalhada
    lines.push('## Detalhamento');
    lines.push('');
    lines.push(`| # | Data Venda | Transação | Valor | Status | events_received | Pixel | Origem | Tag | fbc | Match |`);
    lines.push(`|---|-----------|-----------|-------|--------|----------------|-------|--------|-----|-----|-------|`);

    tableRows.forEach((row, i) => {
        lines.push(`| ${i + 1} | ${row.saleAt} | ${row.tx} | ${row.value} | ${row.status} | ${row.eventsReceived} | ${row.pixel} | ${row.origin} | ${row.tag} | ${row.fbc} | ${row.match} |`);
    });

    lines.push('');
    lines.push('## URLs de Origem Completas');
    lines.push('');
    tableRows.filter(r => r.fullUrl !== '-').forEach((row, i) => {
        lines.push(`- **${row.tx}**: \`${row.fullUrl}\` → ${row.tag}`);
    });

    // Salvar
    const filename = `relatorio-capi-${now.toISOString().substring(0, 10)}.md`;
    const outPath = path.join(__dirname, '..', '..', 'docs', filename);
    fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
    console.log(`\n📄 Relatório salvo em: docs/${filename}`);
    console.log(`   ${r.rows.length} registros | ${successCount} enviados | ${failCount} falhas | ${skipCount} pulados | ${affCount} afiliados\n`);

    // Também imprime resumo no terminal
    console.log('=== RESUMO ===');
    console.log(`✅ Enviados: ${successCount} | ❌ Falhas: ${failCount} | ⏭️ Pulados: ${skipCount}`);
    console.log(`🏷️ Afiliado: ${affCount} | 🔵 Direto: ${successCount + failCount - affCount}`);
    console.log(`💰 Valor total: USD ${totalValue.toFixed(2)}`);

    process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
