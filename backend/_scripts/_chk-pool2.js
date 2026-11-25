const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
(async()=>{
 try{
  const p=await pool.query("select value from app_settings where key='cloak_pixel_pool'");
  const arr=JSON.parse(p.rows[0].value||'[]');
  console.log('pool contém:', arr.map(x=>x.id).join(',')||'(vazio)');
  const h=await pool.query("select value from app_settings where key='cloak_pixel_pool_hosts'");
  console.log('pool hosts (db):', h.rows.length?h.rows[0].value:'(vazio -> default env/zapstalker.com)');
  const n=await pool.query("select count(*)::int n from gestor_domains" ).catch(()=>({rows:[]}));
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
