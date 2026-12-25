#!/usr/bin/env node
/**
 * copy-lovetrack-skins.js
 *
 * Copia as skins white Gram/Zap do lovetrack-web para o /aff de afiliado:
 *   gram.lovetrackinsta.com → /aff/lovetrack-gram/en/
 *   zap.lovetrackinsta.com  → /aff/lovetrack-zap/en/
 *
 * Checkout: os mesmos produtos PerfectPay dos funis EN de afiliado
 * (Instagram IJ6L $47 / recovery IEBA $39; WhatsApp IJ6R $47 / recovery IJ6Q $37).
 * Sem /api/go-checkout (não existe no guardnest). ref+src + aff_host.
 *
 * A escada de upsell é cópia física das escadas já usadas nesses produtos.
 *
 * Não entra no replica-aff.js (Canais). Rodar de novo este script pra atualizar.
 */
'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');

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
];

const SKINS = {
  gram: {
    base: 'https://gram.lovetrackinsta.com',
    dest: path.resolve(__dirname, '..', 'public', 'aff', 'lovetrack-gram', 'en'),
    code: 'PPU38CQIJ6L',
    br: 'PPU38CQIEBA',
    price: 47,
    brPrice: 39,
    key: 'gram',
    pixel: '1134490595915371',
    upsellFrom: path.resolve(__dirname, '..', 'public', 'aff', 'insta-stalker', 'en', 'upsell'),
    upsellRewrite: ['/aff/insta-stalker/en/upsell', '/aff/lovetrack-gram/en/upsell'],
  },
  zap: {
    base: 'https://zap.lovetrackinsta.com',
    dest: path.resolve(__dirname, '..', 'public', 'aff', 'lovetrack-zap', 'en'),
    code: 'PPU38CQIJ6R',
    br: 'PPU38CQIJ6Q',
    price: 47,
    brPrice: 37,
    key: 'zap',
    pixel: '726299943423075',
    upsellFrom: path.resolve(__dirname, '..', 'public', 'aff', 'whatsapp', 'en', 'upsell'),
    upsellRewrite: ['/aff/whatsapp/en/upsell', '/aff/lovetrack-zap/en/upsell'],
  },
};

const PIXELS_TROCAR = [
  '1419946402834818',
  '1134490595915371',
  '1511221260183373',
  '726299943423075',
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

function adaptPaths(html) {
  return html
    .replace(/src="\/insta-stalker\/en\/js\//g, 'src="../../insta-stalker/en/js/')
    .replace(/src='\/insta-stalker\/en\/js\//g, "src='../../insta-stalker/en/js/")
    .replace(/src="\/insta-stalker\/shared\/js\//g, 'src="../../shared/insta/js/')
    .replace(/src='\/insta-stalker\/shared\/js\//g, "src='../../shared/insta/js/");
}

function patchHtml(html, skin) {
  html = adaptPaths(html);
  for (const px of PIXELS_TROCAR) {
    if (px !== skin.pixel) html = html.split(px).join(skin.pixel);
  }
  html = html.replace(/\$47\b/g, '$' + skin.price);
  if (skin.brPrice && skin.brPrice !== 39) {
    html = html.split('$39').join('$' + skin.brPrice);
  }
  return html;
}

function patchNv(js, skin) {
  const main = `https://go.centerpag.com/${skin.code}?upsell=true`;
  const br = `https://go.centerpag.com/${skin.br}?upsell=true`;
  const key = skin.key || (skin.code === 'PPU38CQIJ6L' ? 'gram' : 'zap');
  const checkout = `var CHECKOUT={${key}:'${main}',basic:'${main}',full:'${main}',complete:'${main}',br:'${br}',vip:''}`;
  const price = `var PRICE={${key}:${skin.price},basic:${skin.price},full:${skin.price},complete:${skin.price},br:${skin.brPrice},vip:297}`;

  if (!/var CHECKOUT=\{/.test(js)) throw new Error('nv.js sem CHECKOUT');
  js = js.replace(/var CHECKOUT=\{[^;]*;/, checkout + ';');
  if (/var PRICE=\{/.test(js)) {
    js = js.replace(/var PRICE=\{[^;]*;/, price + ';');
  } else {
    js = checkout + ';\n' + js;
  }

  js = js.replace(
    /try\{var aff=window\.zsAffiliateRef&&window\.zsAffiliateRef\(\);if\(aff&&aff\.value\)\{params\.src=aff\.value;if\(aff\.paramName\)params\[aff\.paramName\]=aff\.value;\}\}catch\(e\)\{\}/g,
    "try{var aff=window.zsAffiliateRef&&window.zsAffiliateRef();if(aff&&aff.value){params.ref=aff.value;params.src=aff.value;}}catch(e){}params.aff_host=location.hostname;"
  );
  if (!js.includes('params.aff_host=')) {
    js = js.replace(
      /return params;(\r?\n)\}(\r?\n)\/\/ Fallback/,
      'params.aff_host=location.hostname;\n  return params;$1}$2// Fallback'
    );
  }

  js = js.replace(/location\.href=['"]\/api\/go-checkout\?['"]\+qs;/g, 'location.href=buildCheckoutURL(plan);');
  js = js.replace(/a\.href=['"]\/api\/go-checkout\?['"]\+qs;/g, 'a.href=buildCheckoutURL(plan);');
  js = js.replace(/['"]\/api\/go-checkout\?['"]\+qs/g, 'buildCheckoutURL(plan)');
  js = js.replace(/Unlock All \\u2014 \$47/g, 'Unlock All \\u2014 $' + skin.price);
  js = js.replace(/Unlock All — \$47/g, 'Unlock All — $' + skin.price);
  return js;
}

function copyUpsells(skin) {
  if (!fs.existsSync(skin.upsellFrom)) {
    console.warn('  ! upsell origem ausente:', skin.upsellFrom);
    return 0;
  }
  const dest = path.join(skin.dest, 'upsell');
  fs.cpSync(skin.upsellFrom, dest, { recursive: true });
  const [fromPath, toPath] = skin.upsellRewrite;
  let n = 0;
  function walk(dir) {
    for (const nome of fs.readdirSync(dir)) {
      const p = path.join(dir, nome);
      if (fs.statSync(p).isDirectory()) { walk(p); continue; }
      if (!/\.(html|js|css)$/i.test(nome)) continue;
      const bruto = fs.readFileSync(p, 'utf8');
      if (!bruto.includes(fromPath)) continue;
      fs.writeFileSync(p, bruto.split(fromPath).join(toPath));
      n++;
    }
  }
  walk(dest);
  return n;
}

(async () => {
  let ok = 0, fail = 0;
  for (const [nome, skin] of Object.entries(SKINS)) {
    fs.mkdirSync(skin.dest, { recursive: true });
    console.log(`\n══ ${nome} → ${path.relative(process.cwd(), skin.dest)}`);
    for (const f of FILES) {
      try {
        const url = `${skin.base}/${f}`;
        console.log(`⬇  ${f}`);
        const buf = await get(url);
        let content = buf.toString('utf8');
        if (f.endsWith('.html')) content = patchHtml(content, skin);
        if (f === 'nv.js') content = patchNv(content, skin);
        fs.writeFileSync(path.join(skin.dest, f), content);
        if (f === 'nv.js') {
          if (content.includes('/api/go-checkout')) throw new Error('nv.js ainda aponta /api/go-checkout');
          if (!content.includes(skin.code)) throw new Error('nv.js sem código PerfectPay ' + skin.code);
        }
        console.log(`  ✓ ${f} (${(buf.length / 1024).toFixed(1)} KB)`);
        ok++;
      } catch (err) {
        console.error(`  ✗ ${f}: ${err.message}`);
        fail++;
      }
    }
    const up = copyUpsells(skin);
    console.log(`  ✓ upsell (${up} arquivos com path reescrito)`);
  }
  console.log(`\nDone: ${ok} ok, ${fail} failed`);
  if (fail) process.exit(1);
})();
