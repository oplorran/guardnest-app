const fs=require('fs');
const h=fs.readFileSync('backend/public/aff/whatsapp/en/light/backredirect.html','utf8');
const blocks=[...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
let err=0; blocks.forEach((b,i)=>{try{new Function(b)}catch(e){err++;console.log('ERRO bloco '+i+': '+e.message)}});
console.log('backredirect /aff: '+blocks.length+' blocos, erros='+err);
