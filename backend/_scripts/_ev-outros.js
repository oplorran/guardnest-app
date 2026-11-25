const fs=require('fs'),path=require('path');
const base='backend/public/aff';
function walk(d,out){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p,out);else if(/\.(html|js)$/.test(e.name))out.push(p)}}
for(const canal of ['tinder-spy/en','snap-stalker/en','credits/en']){
 const dir=path.join(base,canal); if(!fs.existsSync(dir)){console.log('== '+canal+' (NAO EXISTE)');continue}
 const files=[]; walk(dir,files); console.log('\n== '+canal);
 for(const f of files){
  const c=fs.readFileSync(f,'utf8');
  const ev=new Set();
  for(const m of c.matchAll(/fbq\(\s*['"]track(Custom)?['"]\s*,\s*['"]([A-Za-z_]+)['"]/g))ev.add((m[1]?'CUSTOM:':'')+m[2]);
  for(const m of c.matchAll(/['"](init)['"]\s*,\s*['"](\d{10,20})['"]/g))ev.add('init:'+m[2]);
  for(const m of c.matchAll(/(?:sendCAPIEvent|trackEvent)\(\s*['"]([A-Za-z_]+)['"]/g))ev.add('fn:'+m[1]);
  if(ev.size)console.log('  '+f.replace(base+'/','')+' -> '+[...ev].join(','));
 }
}
