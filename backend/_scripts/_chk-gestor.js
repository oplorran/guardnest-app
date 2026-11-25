const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
(async()=>{
 try{
  const r=await pool.query("select key, value from app_settings where key in ('gestor_domains','cloak_pixel_pool','cloak_pixel_hosts')");
  for(const row of r.rows){ console.log('== '+row.key); let v=row.value; try{v=JSON.parse(v)}catch(e){}; console.log(JSON.stringify(v,null,1).slice(0,3000)); }
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
