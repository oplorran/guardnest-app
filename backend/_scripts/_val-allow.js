const fs=require('fs');
const src=fs.readFileSync('backend/public/insta-stalker/en/js/pixel-loader.js','utf8');
const m=src.match(/const ALLOWED_EVENTS = \{([\s\S]*?)\};/);
if(!m){console.log('NAO ACHOU allowlist');process.exit(1)}
const nomes=[...m[1].matchAll(/([A-Za-z]+)\s*:\s*1/g)].map(x=>x[1]);
console.log('allowlist: '+nomes.join(', '));
const deve = {PageView:1,ViewContent:1,Lead:1,CompleteRegistration:1,AddToCart:1,InitiateCheckout:1,Purchase:1};
const falta=Object.keys(deve).filter(k=>!nomes.includes(k));
console.log('faltando: '+(falta.join(',')||'nenhum'));
process.exit(falta.length?1:0);
