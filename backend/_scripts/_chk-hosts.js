const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
(async()=>{
 try{
  const r=await pool.query("select key,value from app_settings where key in ('cloak_pixel_hosts','front_domains')");
  for(const x of r.rows) console.log(x.key+' = '+String(x.value).slice(0,600));
  const g=await pool.query("select key,value from app_settings where key in ('cloak_pixel_hosts')");
  if(!g.rows.length) console.log('cloak_pixel_hosts = (vazio)');
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
