DB="postgresql://guardnest_db_user:QBN9hbnrHeeZOcWhBu7RQPObZm8tARv4@dpg-dc12cujl550s73d6ebo0-a.virginia-postgres.render.com:5432/guardnest_db"
# Marca o timestamp do deploy do widget v23 leve (b47cf251)
DEPLOY="2026-11-11 16:18:00"
for i in $(seq 1 8); do
  NODE_ENV=production DATABASE_URL="$DB" node -e '
  const {Client}=require("pg");const c=new Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
  (async()=>{await c.connect();
  const r=await c.query(`
    SELECT
      COUNT(*) sessoes,
      COUNT(*) FILTER (WHERE coalesce(payment_attempts,0)>0) tentou,
      COUNT(*) FILTER (WHERE sale_is_approved) aprovou,
      COUNT(*) FILTER (WHERE coalesce(payment_attempts,0)=0) abandonou,
      COUNT(*) FILTER (WHERE coalesce(rage_clicks,0)>0) rage,
      ROUND(AVG(NULLIF(ttfi_ms,0))::numeric) ttfi_avg,
      MAX(coalesce(long_tasks,0)) max_lt
    FROM checkout_sessions
    WHERE created_at > timestamp '"'"'2026-11-11 16:18:00'"'"' AT TIME ZONE '"'"'UTC'"'"'`);
  const x=r.rows[0]; const now=new Date(Date.now()-3*3600*1000).toISOString().slice(11,16);
  const tx=+x.tentou?Math.round(100*x.aprovou/x.tentou):0;
  const ab=+x.sessoes?Math.round(100*x.abandonou/x.sessoes):0;
  console.log("[CHECKOUT "+now+" BRT] pós-v23: sessões="+x.sessoes+" tentou="+x.tentou+" aprovou="+x.aprovou+"("+tx+"%) abandonou="+x.abandonou+"("+ab+"%) rage="+x.rage+" TTFI="+x.ttfi_avg+"ms maxLT="+x.max_lt+(+x.ttfi_avg>5000?" ⚠️ TTFI ALTO":" ✅"));
  await c.end();})().catch(e=>console.log("[CHECKOUT] erro:",e.message));'
  sleep 900
done
echo "[CHECKOUT] fim do monitoramento (2h)"
