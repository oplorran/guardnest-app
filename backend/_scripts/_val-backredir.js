const fs=require('fs');
const h=fs.readFileSync('perfectpay/ingles/light/backredirect.html','utf8');
const blocks=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
console.log('blocos <script> inline: '+blocks.length);
let err=0;
blocks.forEach((b,i)=>{ try{ new Function(b); }catch(e){ err++; console.log('  ERRO bloco '+i+': '+e.message); } });
console.log(err? 'FALHOU' : 'todos os blocos inline compilam');
console.log('init: '+(h.match(/fbq\('init'/g)||[]).length+' | noscript: '+(h.match(/facebook\.com\/tr/g)||[]).length);
