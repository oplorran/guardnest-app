#!/usr/bin/env node
/**
 * copy-novsl-funnel.js
 * 
 * Downloads the NoVSL funnel from novsl.lovetrackinsta.com and writes it
 * into backend/public/aff/lovetrack/en/ with paths adapted for the
 * /aff/ prefix used by guardnest-app.
 */
'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');

const BASE = 'https://novsl.lovetrackinsta.com';
const DEST = path.resolve(__dirname, '..', 'public', 'aff', 'lovetrack', 'en');

const FILES = [
  'index.html',
  'alvo.html',
  'pentest.html',
  'instagram.html',
  'relatorio.html',
  'planos.html',
  'nv.js',
  'nv.css',
  'mapa-mundi.svg',
  'painel.html',
];

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return get(res.headers.location).then(resolve, reject);
      }
      if (res.statusCode !== 200) return reject(new Error(`${res.statusCode} for ${url}`));
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

/**
 * Adapt script paths for the /aff/lovetrack/en/ context.
 * 
 * Original (absolute):
 *   /insta-stalker/en/js/pixel-loader.js
 *   /insta-stalker/en/js/instagram-api.js
 *   /insta-stalker/shared/js/face-gender-detector.js
 *   /insta-stalker/shared/js/insta-people.js
 * 
 * Under /aff/lovetrack/en/ these need to reach /aff/:
 *   ../../insta-stalker/en/js/pixel-loader.js
 *   ../../insta-stalker/en/js/instagram-api.js
 *   ../../shared/insta/js/face-gender-detector.js
 *   ../../shared/insta/js/insta-people.js
 */
function adaptPaths(html) {
  return html
    // pixel-loader and instagram-api — from insta-stalker/en/js/
    .replace(/src="\/insta-stalker\/en\/js\//g, 'src="../../insta-stalker/en/js/')
    .replace(/src='\/insta-stalker\/en\/js\//g, "src='../../insta-stalker/en/js/")
    // shared assets — the guardnest-app /aff/shared/insta/ path
    .replace(/src="\/insta-stalker\/shared\/js\//g, 'src="../../shared/insta/js/')
    .replace(/src='\/insta-stalker\/shared\/js\//g, "src='../../shared/insta/js/");
}

(async () => {
  fs.mkdirSync(DEST, { recursive: true });

  let ok = 0, fail = 0;
  for (const f of FILES) {
    try {
      const url = `${BASE}/${f}`;
      console.log(`⬇  ${f}`);
      let buf = await get(url);
      let content = buf.toString('utf8');

      if (f.endsWith('.html')) {
        content = adaptPaths(content);
      }

      fs.writeFileSync(path.join(DEST, f), content, 'utf8');
      console.log(`  ✓ ${f} (${(buf.length / 1024).toFixed(1)} KB)`);
      ok++;
    } catch (err) {
      console.error(`  ✗ ${f}: ${err.message}`);
      fail++;
    }
  }
  console.log(`\nDone: ${ok} ok, ${fail} failed`);
})();
