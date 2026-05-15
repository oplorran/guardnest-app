#!/usr/bin/env node
/**
 * Injeta o <script> /shared/js/upsell-affiliate.js em todos os upsells.
 * Idempotente: se a tag já existir, não reinjeta.
 *
 * Uso:  node perfectpay/_scripts/inject_upsell_affiliate_v1.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TAG = '<script src="/shared/js/upsell-affiliate.js?v=1" defer></script>';
const TAG_MARKER = '/shared/js/upsell-affiliate.js';

const UPSELL_GLOBS = [
    'ingles/upsell',
    'espanhol/upsell',
    'frances/upsell',
    'portugues/upsell',
    'mtz-en/upsell',
    'mtz-es/upsell'
];

function findHtmlFiles(baseDir) {
    const out = [];
    if (!fs.existsSync(baseDir)) return out;
    for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
        const full = path.join(baseDir, entry.name);
        if (entry.isDirectory()) {
            out.push(...findHtmlFiles(full));
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
            out.push(full);
        }
    }
    return out;
}

function inject(filePath) {
    const original = fs.readFileSync(filePath, 'utf8');
    if (original.includes(TAG_MARKER)) {
        return { file: filePath, status: 'skipped' };
    }
    const headCloseIdx = original.toLowerCase().indexOf('</head>');
    if (headCloseIdx === -1) {
        return { file: filePath, status: 'no-head' };
    }
    const before = original.slice(0, headCloseIdx);
    const after = original.slice(headCloseIdx);
    const trimmedBefore = before.replace(/\s+$/, '');
    const newContent =
        trimmedBefore + '\n    ' + TAG + '\n' + after;
    fs.writeFileSync(filePath, newContent, 'utf8');
    return { file: filePath, status: 'injected' };
}

function main() {
    const allFiles = [];
    for (const sub of UPSELL_GLOBS) {
        allFiles.push(...findHtmlFiles(path.join(ROOT, sub)));
    }
    const results = allFiles.map(inject);
    const counts = results.reduce((acc, r) => {
        acc[r.status] = (acc[r.status] || 0) + 1;
        return acc;
    }, {});
    console.log('Files scanned:', allFiles.length);
    console.log('Result counts:', counts);
    for (const r of results) {
        if (r.status !== 'skipped') {
            const rel = path.relative(ROOT, r.file);
            console.log(' -', r.status.padEnd(10), rel);
        }
    }
}

main();
