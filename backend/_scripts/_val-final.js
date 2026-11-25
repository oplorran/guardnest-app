const fs=require('fs'),path=require('path');
const base='backend/public/aff';
console.log('== insta: allowlist por idioma');
for(const l of ['en','es','pt','fr','it','de','es-iso','pt-iso']){
 const f=path.join(base,'insta-stalker',l,'js','pixel-loader.js');
 const c=fs.readFileSync(f,'utf8');
 const filtro=/ALLOWED_EVENTS/.test(c);
 const ev=['Lead','CompleteRegistration','ViewContent','AddToCart','InitiateCheckout','Purchase'];
 const bloqueados=filtro? ev.filter(e=>!new RegExp(e+':\\s*1').test(c)) : [];
 console.log('  '+l+' | filtro='+(filtro?'SIM':'nao')+' | bloqueados='+(bloqueados.length?bloqueados.join(','):'nenhum'));
}
console.log('\n== whatsapp EN: init por pagina');
function walk(d,o){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p,o);else if(e.name.endsWith('.html'))o.push(p)}}
const hs=[];walk(path.join(base,'whatsapp','en'),hs);
let sem=[];
for(const h of hs){const c=fs.readFileSync(h,'utf8'); if(/fbq\(/.test(c)&&!/fbq\(\s*['"]init['"]/.test(c)) sem.push(h.replace(base+'/',''))}
console.log('  html com fbq mas SEM init: '+(sem.length?sem.join(', '):'nenhum'));
const br=fs.readFileSync(path.join(base,'whatsapp','en','light','backredirect.html'),'utf8');
console.log('  backredirect -> init='+(br.match(/fbq\('init'/g)||[]).length+' noscript='+(br.match(/facebook\.com\/tr/g)||[]).length);
