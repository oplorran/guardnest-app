const fs=require('fs');
for (const f of ['backend/public/aff/whatsapp/en/phone.html','backend/public/aff/whatsapp/en/light/phone.html','backend/public/aff/whatsapp/en/js/fc.js','backend/public/aff/whatsapp/en/js/facebook-capi.js']) {
  const c=fs.readFileSync(f,'utf8');
  const ev=new Set();
  for (const m of c.matchAll(/fbq\(\s*['"]track(Custom)?['"]\s*,\s*['"]([A-Za-z_]+)['"]/g)) ev.add((m[1]?'CUSTOM:':'')+m[2]);
  for (const m of c.matchAll(/sendEvent\(\s*['"]([A-Za-z_]+)['"]/g)) ev.add('sendEvent:'+m[1]);
  const ids=[...new Set([...c.matchAll(/'(\d{15,16})'/g)].map(m=>m[1]))];
  console.log(f.replace('backend/public/aff/','')+' | ev: '+[...ev].join(',')+' | ids: '+ids.join(','));
}
