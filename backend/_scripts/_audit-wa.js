const fs=require('fs'),path=require('path');
const base='perfectpay/ingles';
function walk(d,out){for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);if(e.isDirectory())walk(p,out);else if(e.name.endsWith('.html'))out.push(p)}}
const files=[];walk(base,files);
const sem=[],com=[];
for(const f of files){const c=fs.readFileSync(f,'utf8');const m=c.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{15,16})['"]/g);if(m)com.push([f,m.length]);else sem.push(f)}
console.log('TOTAL html: '+files.length+' | com init: '+com.length+' | SEM init: '+sem.length);
console.log('\n--- SEM INIT:');
sem.forEach(f=>console.log('  '+f.replace(base+'/','')));
