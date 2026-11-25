const path=require('path');const R=path.join(__dirname,'..','..');
require('dotenv').config({path:path.join(R,'.env')});
const {Pool}=require('pg');const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
(async()=>{
 try{
  const ids=['2315047346005214','1497004422492073','1501461672081981','726299943423075','1511221260183373'];
  const r=await pool.query("select host,email,pixel_id,case when coalesce(pixel_token,'')='' then 'SEM_TOKEN' else 'com_token' end tk,status from afiliado_dominio where pixel_id = ANY($1)",[ids]);
  console.log('afiliado_dominio:', JSON.stringify(r.rows,null,1));
  const tot=await pool.query("select count(*)::int n, count(pixel_id)::int com_px, count(pixel_token)::int com_tk from afiliado_dominio");
  console.log('total/px/tk:', JSON.stringify(tot.rows[0]));
  const st=await pool.query("select status, count(*)::int n from afiliado_dominio group by status");
  console.log('status:', JSON.stringify(st.rows));
 }catch(e){console.log('ERR',e.message)}
 process.exit(0);
})();
