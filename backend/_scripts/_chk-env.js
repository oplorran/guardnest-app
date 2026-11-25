const ids=['2315047346005214','1497004422492073','1501461672081981','726299943423075'];
const fs=require('fs');
const env=fs.readFileSync('.env','utf8').split(/\r?\n/).filter(Boolean);
for (const i of ids) {
  const hits=env.filter(l=>l.includes(i));
  console.log(i+' -> .env: '+(hits.length?hits.join(' | '):'AUSENTE'));
}
console.log('--- chaves de pixel no .env:');
env.filter(l=>/PIXEL|TOKEN/.test(l)&&/^[A-Z]/.test(l)).forEach(l=>console.log(l.split('=')[0]+'='+(l.split('=')[1]||'').slice(0,14)));
