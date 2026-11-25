const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
const ID='1134490595915371';
(async()=>{
 try{
  const s=await pool.query("select key,value from app_settings");
  for(const r of s.rows){ if(String(r.value).includes(ID)) console.log('app_settings.'+r.key+' -> contem o id'); }
  const g=JSON.parse((s.rows.find(x=>x.key==='gestor_domains')||{}).value||'[]').filter(e=>e.pixel&&e.pixel.id===ID);
  g.forEach(e=>console.log('gestor "'+e.gestor+'" hosts='+e.hosts.join(',')+' rotas='+(e.rotas||[]).join(',')+' token='+(e.pixel.token?'SIM':'nao')));
  const d=await pool.query("select host,pixel_id from afiliado_dominio where pixel_id=$1",[ID]);
  console.log('afiliado_dominio: '+(d.rows.length?JSON.stringify(d.rows):'nenhum'));
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
