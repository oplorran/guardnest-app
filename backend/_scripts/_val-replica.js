const fs=require('fs'),path=require('path');
const base='backend/public/aff';
let ok=0,ruim=0;
for(const lang of ['en','es','pt','fr','it','de','es-iso','pt-iso']){
 const f=path.join(base,'insta-stalker',lang,'js','pixel-loader.js');
 if(!fs.existsSync(f)){console.log('FALTA '+lang);ruim++;continue}
 const c=fs.readFileSync(f,'utf8');
 const temLead=/Lead:\s*1/.test(c), temCR=/CompleteRegistration:\s*1/.test(c), temVC=/ViewContent:\s*1/.test(c);
 if(temLead&&temCR&&temVC){ok++}else{console.log('INCOMPLETO '+lang+' lead='+temLead+' cr='+temCR+' vc='+temVC);ruim++}
}
console.log('allowlist -> ok:'+ok+' ruim:'+ruim);
const br=fs.readFileSync(path.join(base,'whatsapp','en','light','backredirect.html'),'utf8');
console.log('backredirect init: '+(br.match(/fbq\('init'/g)||[]).length+' | noscript: '+(br.match(/facebook\.com\/tr/g)||[]).length);
