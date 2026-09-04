#!/usr/bin/env node
'use strict';
/**
 * Preenche `page_url` e `funnel` nos eventos antigos de `funnel_events`.
 *
 * POR QUE. O rastreador antigo (POST /api/track-event) gravava a URL só dentro
 * do `metadata` e deixava `page_url` e `funnel` nulos — 57% das linhas dos
 * últimos 7 dias. Pra saber de que funil era o evento, o painel tinha que rodar
 * ILIKE sobre `metadata->>'url'`, e isso obriga o Postgres a descomprimir os
 * 289 MB de JSONB da tabela linha por linha. Medido: 31s numa query com teto de
 * 20s, ou seja o card principal do funil devolvia HTTP 500 em produção.
 *
 * A gravação já foi corrigida (ver public.js). Este script arruma o passado,
 * usando a MESMA `keyFromUrl()` do registro pra não haver duas verdades.
 *
 * COMO. Em lotes, de trás pra frente (mais recente primeiro, que é o que o
 * painel olha). Só mexe em linha com `page_url` vazio — as do rastreador novo
 * já estão certas e não são tocadas.
 *
 *   node _scripts/_backfill-funnel-cols.js --dry          # só mede
 *   node _scripts/_backfill-funnel-cols.js --dias=30      # aplica em 30 dias
 *   node _scripts/_backfill-funnel-cols.js                # aplica em tudo
 */
const { Client } = require('pg');
const funnelRegistry = require('../src/lib/funnel-registry');

const LOTE = 5000;
const seco = process.argv.includes('--dry');
const argDias = (process.argv.find((a) => a.startsWith('--dias=')) || '').split('=')[1];
const dias = argDias ? parseInt(argDias, 10) : null;

(async () => {
    const c = new Client({
        connectionString: process.env.DATABASE_URL,
        ssl: { rejectUnauthorized: false },
    });
    await c.connect();
    await c.query("SET statement_timeout='120s'");

    const janela = dias ? `AND created_at >= now() - interval '${dias} days'` : '';
    const pendentes = `(page_url IS NULL OR page_url = '') AND metadata->>'url' IS NOT NULL ${janela}`;

    const { rows: [{ n: total }] } = await c.query(
        `SELECT count(*)::int n FROM funnel_events WHERE ${pendentes}`
    );
    console.log(`pendentes: ${total.toLocaleString('pt-BR')} linhas` + (dias ? ` (${dias} dias)` : ' (tudo)'));
    if (!total) { await c.end(); return; }

    if (seco) {
        const { rows } = await c.query(
            `SELECT metadata->>'url' url, metadata->>'funnelLanguage' lang
             FROM funnel_events WHERE ${pendentes} ORDER BY created_at DESC LIMIT 2000`
        );
        const dist = new Map();
        for (const r of rows) {
            const k = funnelRegistry.keyFromUrl(r.url, r.lang) || '(sem chave)';
            dist.set(k, (dist.get(k) || 0) + 1);
        }
        console.log('\namostra de 2.000 linhas, chave que seria gravada:');
        for (const [k, n] of [...dist].sort((a, b) => b[1] - a[1])) {
            console.log('  ' + k.padEnd(16) + String(n).padStart(6) + '  ' + (n / rows.length * 100).toFixed(1) + '%');
        }
        await c.end();
        return;
    }

    let feitos = 0, semChave = 0;
    const t0 = Date.now();
    // Cursor (created_at, id) andando pra trás. Sem ele, cada lote recomeçaria do
    // topo e teria que pular as linhas já preenchidas — ficaria quadrático.
    let cursor = null;
    for (;;) {
        const { rows } = await c.query(
            `SELECT id, created_at, metadata->>'url' url, metadata->>'funnelLanguage' lang
             FROM funnel_events
             WHERE ${pendentes}
               ${cursor ? 'AND (created_at, id) < ($1::timestamptz, $2::bigint)' : ''}
             ORDER BY created_at DESC, id DESC LIMIT ${LOTE}`,
            cursor ? [cursor.ts, cursor.id] : []
        );
        if (!rows.length) break;
        const ultima = rows[rows.length - 1];
        cursor = { ts: ultima.created_at, id: ultima.id };

        const ids = [], urls = [], chaves = [];
        for (const r of rows) {
            const k = funnelRegistry.keyFromUrl(r.url, r.lang);
            if (!k) semChave++;
            ids.push(r.id);
            urls.push(r.url);
            chaves.push(k); // null é aceitável: page_url passa a existir e já basta
        }

        await c.query(
            `UPDATE funnel_events AS e
                SET page_url = v.url, funnel = COALESCE(e.funnel, v.funnel)
               FROM (SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[]) AS t(id, url, funnel)) AS v
              WHERE e.id = v.id`,
            [ids, urls, chaves]
        );

        feitos += rows.length;
        const seg = (Date.now() - t0) / 1000;
        const taxa = feitos / seg;
        const falta = Math.max(0, total - feitos);
        process.stdout.write(
            `\r  ${feitos.toLocaleString('pt-BR')}/${total.toLocaleString('pt-BR')}` +
            `  ${(feitos / total * 100).toFixed(1)}%  ${taxa.toFixed(0)} linhas/s` +
            `  faltam ~${(falta / taxa / 60).toFixed(1)} min   `
        );
        // respiro pro autovacuum e pros postbacks (pool tem max=10)
        await new Promise((r) => setTimeout(r, 250));
    }

    console.log(`\n\nfeito: ${feitos.toLocaleString('pt-BR')} linhas em ${((Date.now() - t0) / 1000 / 60).toFixed(1)} min`);
    if (semChave) console.log(`  ${semChave} sem chave de funil (URL não reconhecida) — page_url gravado de todo modo`);

    await c.query('ANALYZE funnel_events');
    console.log('  ANALYZE rodado');
    await c.end();
})().catch((e) => { console.error('\nFATAL ' + e.message); process.exit(1); });
