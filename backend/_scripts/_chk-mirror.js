const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
(async()=>{
 try{
  const r=await pool.query("select value from app_settings where key='capi_mirror_pixels'");
  const arr=JSON.parse(r.rows[0].value||'[]');
  arr.forEach(p=>console.log('mirror -> id='+p.id+' nome="'+(p.name||'')+'" scope="'+(p.scope||'')+'" token='+(p.token?'SIM':'nao')));
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
