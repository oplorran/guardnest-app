const { Pool } = require("pg");
const p = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
(async () => {
  try {
    console.log("=== CHAMADAS por PROVEDOR (24h) ===");
    const byProv = await p.query(`
      SELECT provider, COUNT(*)::int calls,
             SUM(CASE WHEN success THEN 1 ELSE 0 END)::int ok
      FROM external_api_logs
      WHERE created_at > NOW() - INTERVAL '24 hours'
        AND provider IN ('pro_social','stable_fallback','realtime_fallback2','flash_fallback3','insta120_fallback4')
      GROUP BY provider ORDER BY calls DESC`);
    let tot=0; for (const r of byProv.rows){ tot+=r.calls; console.log(`  ${r.provider.padEnd(20)} ${String(r.calls).padStart(7)} calls  ${String(r.ok).padStart(6)} ok (${(r.ok*100/r.calls).toFixed(1)}%)`);}
    console.log(`  TOTAL CALLS 24h: ${tot}`);

    console.log("\n=== CHAMADAS por OPERACAO (todos provedores, 24h) ===");
    const byOp = await p.query(`
      SELECT COALESCE(operation,'?') op, COUNT(*)::int calls,
             SUM(CASE WHEN success THEN 1 ELSE 0 END)::int ok
      FROM external_api_logs
      WHERE created_at > NOW() - INTERVAL '24 hours'
        AND provider IN ('pro_social','stable_fallback','realtime_fallback2','flash_fallback3','insta120_fallback4')
      GROUP BY 1 ORDER BY calls DESC`);
    for (const r of byOp.rows) console.log(`  ${r.op.padEnd(20)} ${String(r.calls).padStart(7)} calls  ${(r.ok*100/r.calls).toFixed(1)}% ok`);

    console.log("\n=== VOLUME REAL de usuarios (24h) ===");
    // leads = pessoas que preencheram; userid distinct = perfis unicos buscados
    try { const l = await p.query(`SELECT COUNT(*)::int n FROM insta_stalker_leads WHERE created_at > NOW() - INTERVAL '24 hours'`); console.log(`  leads (formulario) 24h: ${l.rows[0].n}`);} catch(e){ console.log("  leads: "+e.message);}

    console.log("\n=== CACHE ===");
    for (const t of ['insta_profile_cache','insta_api_cache']) {
      try { const c = await p.query(`SELECT COUNT(*)::int n, MAX(updated_at) last FROM ${t}`); console.log(`  ${t}: ${c.rows[0].n} linhas, ultimo ${c.rows[0].last? c.rows[0].last.toISOString().slice(0,16):'?'}`);}
      catch(e){ try { const c2 = await p.query(`SELECT COUNT(*)::int n FROM ${t}`); console.log(`  ${t}: ${c2.rows[0].n} linhas (sem updated_at)`);} catch(e2){ console.log(`  ${t}: ${e2.message}`);} }
    }
    // quantas linhas do cache foram criadas nas ultimas 24h (indicador de reuso vs novos)
    try { const c = await p.query(`SELECT COUNT(*)::int n FROM insta_api_cache WHERE created_at > NOW() - INTERVAL '24 hours'`); console.log(`  insta_api_cache criadas nas ultimas 24h: ${c.rows[0].n}`);} catch(e){}
  } catch (e) { console.error("ERRO:", e.message); } finally { await p.end(); }
})();
