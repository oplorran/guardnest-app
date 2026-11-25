const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
const ids=['2315047346005214','1497004422492073','1501461672081981','726299943423075','1419946402834818'];
(async()=>{
 try{
  const r=await pool.query("select key, value from app_settings");
  for(const id of ids){
    const donos=r.rows.filter(x=>String(x.value).includes(id)).map(x=>x.key);
    console.log(id+' -> app_settings: '+(donos.length?donos.join(','):'AUSENTE'));
  }
  const g=JSON.parse(r.rows.find(x=>x.key==='gestor_domains').value);
  console.log('gestores:', g.map(e=>e.gestor+' ['+(e.pixel&&e.pixel.id||'-')+'] rotas='+(e.rotas||[]).join('|')).join(' ; '));
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
