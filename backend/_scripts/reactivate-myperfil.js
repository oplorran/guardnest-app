const p = require('../src/database');
(async () => {
  await p.query(`UPDATE resend_blast_domains SET active=true, warmup_day=0, last_ramp_eval=NULL,
    last_note='reativado dia 0 apos fix TZ+cap (myperfil saudavel)' WHERE from_email='team@myperfil.com'`);
  await p.query(`UPDATE resend_blast_domains SET active=false, warmup_day=0, last_ramp_eval=NULL,
    last_note='pausado 24-48h: bloqueio transitorio Microsoft (Hotmail 550) apos overshoot' WHERE from_email='team@agenciagram.com'`);
  const r = await p.query(`SELECT from_email, active, warmup_day, last_note FROM resend_blast_domains ORDER BY from_email`);
  console.log(JSON.stringify(r.rows, null, 2));
  await p.end();
})().catch(e => { console.error(e); process.exit(1); });
