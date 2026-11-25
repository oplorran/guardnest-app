const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
(async()=>{
 try{
  const r=await pool.query("select value from app_settings where key='gestor_domains'");
  const g=JSON.parse(r.rows[0].value);
  for(const e of g) console.log(e.gestor+' | hosts='+(e.hosts||[]).join(',')+' | rotas='+(e.rotas||[]).join(',')+' | pixel='+(e.pixel&&e.pixel.id||'-'));
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
