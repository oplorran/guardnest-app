#!/usr/bin/env node
/**
 * Re-testa números que tinham rapid_error nas últimas 24h (produção: railway run).
 * Uso: cd backend && railway run node scripts/retest-rapid-failures-24h.js
 */
'use strict';

const path = require('path');
const backendRoot = path.join(__dirname, '..');
process.chdir(backendRoot);
require('dotenv').config({ path: path.join(backendRoot, '.env') });

const pool = require(path.join(backendRoot, 'src', 'database'));
const { enrichWhatsappProfileFromRapid } = require(path.join(backendRoot, 'src', 'services', 'whatsapp-data-rapid'));

const DELAY_MS = parseInt(process.env.RETEST_DELAY_MS || '250', 10);
/** 0 = sem limite (pode demorar horas com centenas de números) */
const RETEST_MAX = parseInt(process.env.RETEST_MAX || '0', 10);

async function main() {
    const r = await pool.query(`
        SELECT DISTINCT phone FROM whatsapp_check_logs
        WHERE created_at >= NOW() - INTERVAL '24 hours'
          AND rapid_error IS NOT NULL AND rapid_error != ''
        ORDER BY phone
    `);
    let phones = r.rows.map((x) => x.phone);
    if (RETEST_MAX > 0 && phones.length > RETEST_MAX) {
        phones = phones.slice(0, RETEST_MAX);
    }

    console.log(
        JSON.stringify({
            phase: 'start',
            distinctPhones: phones.length,
            window: '24h',
            filter: 'rapid_error IS NOT NULL'
        })
    );

    if (phones.length === 0) {
        console.log(JSON.stringify({ phase: 'summary', message: 'nenhum registo com falha Rapid nas últimas 24h' }));
        await pool.end();
        return;
    }

    const summary = {
        total: phones.length,
        rapidCallOk: 0,
        rapidCallStillError: 0,
        withFallbackImage: 0,
        withName: 0,
        errorCounts: {}
    };

    for (let i = 0; i < phones.length; i++) {
        const phone = phones[i];
        const digits = String(phone).replace(/\D/g, '');

        const prev = await pool.query(
            `SELECT rapid_error FROM whatsapp_check_logs
             WHERE phone = $1 AND created_at >= NOW() - INTERVAL '24 hours'
               AND rapid_error IS NOT NULL AND rapid_error != ''
             ORDER BY created_at DESC LIMIT 1`,
            [phone]
        );
        const prevErr = prev.rows[0]?.rapid_error || '?';

        try {
            const result = await enrichWhatsappProfileFromRapid(digits);
            const err = result?.diag?.rapid?.error || null;
            if (!err) {
                summary.rapidCallOk++;
            } else {
                summary.rapidCallStillError++;
                summary.errorCounts[err] = (summary.errorCounts[err] || 0) + 1;
            }
            if (result?.fallbackImage) summary.withFallbackImage++;
            if (result?.name) summary.withName++;

            console.log(
                JSON.stringify({
                    n: i + 1,
                    total: phones.length,
                    phone: digits,
                    previousLoggedError: prevErr,
                    nowRapidError: err,
                    fallbackImage: !!result?.fallbackImage,
                    name: !!result?.name,
                    durationMs: result?.diag?.rapid?.durationMs
                })
            );
        } catch (e) {
            console.log(JSON.stringify({ phone: digits, exception: e.message }));
            summary.rapidCallStillError++;
        }

        if (i < phones.length - 1) {
            await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
        }
    }

    console.log(JSON.stringify({ phase: 'summary', ...summary }));
    await pool.end();
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
