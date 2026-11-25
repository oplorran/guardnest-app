const fs=require('fs');
const a=fs.readFileSync('backend/public/insta-stalker/en/js/pixel-loader.js','utf8').split(/\r?\n/);
const b=fs.readFileSync('backend/public/insta-stalker/es/js/pixel-loader.js','utf8').split(/\r?\n/);
console.log('linhas en='+a.length+' es='+b.length);
const setB=new Set(b.map(s=>s.trim()));
const soEn=a.filter(l=>l.trim()&&!setB.has(l.trim()));
console.log('\n--- linhas só no EN ('+soEn.length+'):');
soEn.slice(0,40).forEach(l=>console.log('  | '+l.trim().slice(0,110)));
