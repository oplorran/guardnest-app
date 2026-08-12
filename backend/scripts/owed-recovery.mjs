/**
 * Owed-credits recovery blast (ActiveCampaign).
 *
 * Público: compradores que PAGARAM por créditos mas nunca criaram conta no
 * console — os créditos ficam banked em `zapspy_owed_credits` (claimed_at IS
 * NULL) e entram sozinhos assim que a pessoa se registra com o mesmo e-mail
 * (claimOwedCredits no console). Este script os convida a se registrar.
 *
 * Personalização (2 campos AC, merge tags no assunto/corpo/CTA):
 *   %OWED_CREDITS% -> nº de créditos reservados, já formatado (ex.: "22,500")
 *   %OWED_CLAIM%   -> link ÚNICO por pessoa: app.stalkerspy.com/register?claim=<jwt>
 *                     O token (HS256, purpose "owed-claim", assinado com o
 *                     JWT_SECRET do console) trava o e-mail e revela os créditos
 *                     na landing — mesmo formato que o /register já valida.
 *
 * Idempotência: após cada envio OK marcamos recovered_at nas linhas daquele
 * e-mail. Re-rodar o `send` pula quem já foi contatado. `test` não marca nada.
 *
 * Env necessárias (injetar via Railway):
 *   AC_API_URL, AC_API_KEY   (backend do funil)
 *   DATABASE_URL             (Postgres compartilhado)
 *   JWT_SECRET               (do console zapspy-app — pra assinar o claim)
 *   REGISTER_BASE (opcional) default https://app.stalkerspy.com/register
 *
 * Uso (rodar dentro de backend/, onde estão pg + jsonwebtoken):
 *   node scripts/owed-recovery.mjs count
 *   node scripts/owed-recovery.mjs assets
 *   node scripts/owed-recovery.mjs test suporte@exemplo.com
 *   node scripts/owed-recovery.mjs send            # dry-run (lista, não envia)
 *   node scripts/owed-recovery.mjs send --confirm  # DISPARA de verdade
 *   node scripts/owed-recovery.mjs send --confirm --limit 20
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";
import jwt from "jsonwebtoken";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ASSETS_FILE = join(__dirname, ".owed-recovery-assets.json");

const AC_API_URL = (process.env.AC_API_URL || "").replace(/\/+$/, "");
const AC_API_KEY = process.env.AC_API_KEY || "";
const DATABASE_URL = process.env.DATABASE_URL || "";
const JWT_SECRET = process.env.JWT_SECRET || "";
const REGISTER_BASE = (process.env.REGISTER_BASE || "https://stalker.xaimonitor.com/register").trim();

const FROM_EMAIL = "noreply@xaimonitor.com";
const FROM_NAME = "ZapSpy.ai";
const SUPPORT_EMAIL = "suportwhatsdetect@gmail.com";
const LIST_NAME = "ZapSpy - Owed Credits Recovery";
const CAMPAIGN_NAME = "Owed Credits Recovery EN";
const SUBJECT = "You have %OWED_CREDITS% credits waiting 🔓";

function requireEnv() {
  const missing = [];
  if (!AC_API_URL) missing.push("AC_API_URL");
  if (!AC_API_KEY) missing.push("AC_API_KEY");
  if (!DATABASE_URL) missing.push("DATABASE_URL");
  if (!JWT_SECRET) missing.push("JWT_SECRET");
  if (missing.length) {
    console.error("Missing env:", missing.join(", "));
    process.exit(1);
  }
}

// ==================== AC helpers ====================

async function acV1Get(action, params = {}) {
  const qs = new URLSearchParams({ api_key: AC_API_KEY, api_action: action, api_output: "json", ...params });
  const r = await fetch(`${AC_API_URL}/admin/api.php?${qs}`);
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { result_code: 0, result_message: t.slice(0, 200) }; }
}

async function acV1Post(action, form) {
  const url = `${AC_API_URL}/admin/api.php?api_action=${action}&api_output=json`;
  const body = new URLSearchParams({ api_key: AC_API_KEY, ...form });
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });
  const t = await r.text();
  try { return JSON.parse(t); } catch { return { result_code: 0, result_message: t.slice(0, 200) }; }
}

async function acV3(method, endpoint, body) {
  const opts = { method, headers: { "Api-Token": AC_API_KEY, "Content-Type": "application/json", Accept: "application/json" } };
  if (body && (method === "POST" || method === "PUT")) opts.body = JSON.stringify(body);
  const r = await fetch(`${AC_API_URL}/api/3/${endpoint}`, opts);
  const t = await r.text();
  let data = null;
  if (t) { try { data = JSON.parse(t); } catch { data = t; } }
  if (!r.ok) return { _http: r.status, _err: data };
  return data;
}

// ==================== assets (field + list + message + campaign) ====================

function loadAssets() {
  if (existsSync(ASSETS_FILE)) { try { return JSON.parse(readFileSync(ASSETS_FILE, "utf8")); } catch {} }
  return {};
}
function saveAssets(a) { writeFileSync(ASSETS_FILE, JSON.stringify(a, null, 2)); }

async function findFieldByPerstag(perstag) {
  let offset = 0;
  while (true) {
    const d = await acV3("GET", `fields?limit=100&offset=${offset}`);
    const fields = d?.fields || [];
    const hit = fields.find((f) => (f.perstag || "").toUpperCase() === perstag.toUpperCase());
    if (hit) return { id: hit.id, perstag: hit.perstag };
    if (fields.length < 100) return null;
    offset += 100;
  }
}

async function ensureField(title, perstag) {
  const existing = await findFieldByPerstag(perstag);
  if (existing) return existing;
  const d = await acV3("POST", "fields", { field: { type: "text", title, perstag, visible: 1 } });
  const f = d?.field;
  if (!f?.id) throw new Error(`field create failed (${perstag}): ${JSON.stringify(d).slice(0, 300)}`);
  // relid 0 => disponível em todas as listas
  await acV3("POST", "fieldRels", { fieldRel: { field: f.id, relid: 0 } });
  return { id: f.id, perstag: f.perstag || perstag };
}

function buildHtml() {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;">
<tr><td align="center" style="padding:20px 10px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:4px;">
<tr><td style="padding:40px 40px 30px 40px;color:#333;font-size:15px;line-height:1.6;">
<p>Hi,</p>
<p>Good news — your ZapSpy purchase was approved and <strong>%OWED_CREDITS% credits</strong> are reserved in your name. 🎉</p>
<p>They haven't been unlocked yet because your account on the new <strong>Intelligence Panel</strong> hasn't been created. It takes about 30 seconds: create your account with <strong>this same email</strong> and your <strong>%OWED_CREDITS% credits</strong> land in your balance automatically.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:25px auto;">
<tr><td align="center" style="background:linear-gradient(90deg,#fa7e1e,#d62976,#4f5bd5);border-radius:6px;">
<a href="%OWED_CLAIM%" target="_blank" style="display:inline-block;padding:15px 34px;color:#fff;text-decoration:none;font-size:15px;font-weight:bold;letter-spacing:0.3px;">Unlock my %OWED_CREDITS% credits</a>
</td></tr>
</table>
<p>Inside, you can analyze a target's <strong>WhatsApp <em>and</em> Instagram</strong> from one place — profile photos, stories, who they interact with the most and much more. <strong>100% discreet</strong>: the person is never notified.</p>
<p>Enjoy,<br>The ZapSpy.ai Team</p>
</td></tr>
<tr><td style="padding:0 40px;"><hr style="border:none;border-top:1px solid #eee;"></td></tr>
<tr><td style="padding:20px 40px 10px 40px;color:#333;font-size:13px;line-height:1.5;">
<p><strong>Need help?</strong></p>
<p>Just reply to this email or contact us: <a href="mailto:${SUPPORT_EMAIL}" style="color:#d62976;">${SUPPORT_EMAIL}</a></p>
</td></tr>
<tr><td style="padding:20px 40px 30px 40px;color:#999;font-size:11px;line-height:1.4;text-align:center;">
<p>ZapSpy.ai, Av. Rivadavia 10219, C1408 Buenos Aires, AR</p>
<p><a href="%UNSUBSCRIBELINK%" style="color:#999;">Unsubscribe</a> | <a href="https://zapspy.ai/privacy" style="color:#999;">Privacy Policy</a></p>
</td></tr>
</table>
</td></tr></table></body></html>`;
}

async function createAssets() {
  const assets = loadAssets();

  // 1) custom fields
  const fCredits = await ensureField("Owed Credits", "OWED_CREDITS");
  const fClaim = await ensureField("Owed Claim URL", "OWED_CLAIM");
  assets.fields = { credits: fCredits, claim: fClaim };
  console.log(`  field OWED_CREDITS id=${fCredits.id} | OWED_CLAIM id=${fClaim.id}`);

  // 2) list (v3)
  if (!assets.listId) {
    const created = await acV3("POST", "lists", {
      list: {
        name: LIST_NAME,
        stringid: LIST_NAME.toLowerCase().replace(/[^a-z0-9]/g, "-"),
        sender_url: "https://xaimonitor.com",
        sender_reminder: "You are a ZapSpy customer with reserved credits.",
      },
    });
    assets.listId = parseInt(created?.list?.id, 10);
    if (!assets.listId) throw new Error(`list create failed: ${JSON.stringify(created).slice(0, 300)}`);
  }
  console.log(`  listId=${assets.listId}`);

  // 3) message (v1)
  const msgPayload = {
    format: "html", htmlconstructor: "editor", subject: SUBJECT,
    fromemail: FROM_EMAIL, fromname: FROM_NAME, reply2: FROM_EMAIL,
    priority: "3", charset: "utf-8", encoding: "quoted-printable",
    html: buildHtml(), textcopy: "",
  };
  msgPayload[`p[${assets.listId}]`] = String(assets.listId);
  const msg = await acV1Post("message_add", msgPayload);
  if (!msg?.id) throw new Error(`message_add failed: ${msg?.result_message || JSON.stringify(msg).slice(0, 300)}`);
  assets.messageId = parseInt(msg.id, 10);
  console.log(`  messageId=${assets.messageId}`);

  // 4) campaign (v1)
  const sdate = new Date().toISOString().slice(0, 19).replace("T", " ");
  const campPayload = {
    type: "single", name: CAMPAIGN_NAME, sdate, status: "0", public: "1",
    tracklinks: "all", tracklinksanalytics: "0", trackreads: "1", trackreadsanalytics: "0",
    htmlunsub: "1", textunsub: "1",
  };
  campPayload[`p[${assets.listId}]`] = String(assets.listId);
  campPayload[`m[${assets.messageId}]`] = "100";
  const camp = await acV1Post("campaign_create", campPayload);
  if (!camp?.id) throw new Error(`campaign_create failed: ${camp?.result_message || JSON.stringify(camp).slice(0, 300)}`);
  assets.campaignId = parseInt(camp.id, 10);
  console.log(`  campaignId=${assets.campaignId}`);

  saveAssets(assets);
  return assets;
}

// ==================== send ====================

function signClaim(email) {
  return jwt.sign(
    { purpose: "owed-claim", email: email.trim().toLowerCase() },
    JWT_SECRET,
    { algorithm: "HS256", expiresIn: 60 * 60 * 24 * 90 },
  );
}

function claimUrl(email) {
  const token = signClaim(email);
  const p = new URLSearchParams({
    claim: token,
    utm_source: "email_buyers", utm_medium: "email",
    utm_campaign: "owed_recovery", src: "blast_owed",
  });
  return `${REGISTER_BASE}?${p.toString()}`;
}

async function setContactFields(email, creditsFormatted, url, assets) {
  const body = {
    contact: {
      email,
      fieldValues: [
        { field: String(assets.fields.credits.id), value: creditsFormatted },
        { field: String(assets.fields.claim.id), value: url },
      ],
    },
  };
  const d = await acV3("POST", "contact/sync", body);
  return d?.contact?.id || null;
}

async function subscribeToList(contactId, listId) {
  const d = await acV3("POST", "contactLists", { contactList: { list: String(listId), contact: String(contactId), status: 1 } });
  return !!(d && !d._err);
}

async function sendOne(email, credits, assets) {
  const formatted = Number(credits).toLocaleString("en-US");
  const url = claimUrl(email);
  const contactId = await setContactFields(email, formatted, url, assets);
  if (!contactId) throw new Error("contact/sync failed (AC limit or 5xx)");
  let subOk = false;
  for (let a = 1; a <= 4 && !subOk; a++) {
    subOk = await subscribeToList(contactId, assets.listId);
    if (!subOk && a < 4) await new Promise((r) => setTimeout(r, 800 * a));
  }
  if (!subOk) throw new Error("subscribeToList failed");
  const res = await acV1Get("campaign_send", { email, campaignid: assets.campaignId, messageid: 0, type: "mime", action: "send" });
  if (res?.result_code !== 1) throw new Error(res?.result_message || "campaign_send failed");
  return true;
}

// ==================== DB ====================

function db() { return new pg.Client({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000, statement_timeout: 30000 }); }

async function fetchAudience(client, limit) {
  const { rows } = await client.query(
    `SELECT lower(email) AS email, SUM(credits)::bigint AS credits, COUNT(*)::int AS sales
       FROM zapspy_owed_credits
      WHERE claimed_at IS NULL AND recovered_at IS NULL AND email IS NOT NULL AND email <> ''
      GROUP BY lower(email)
      ORDER BY SUM(credits) DESC
      ${limit ? `LIMIT ${parseInt(limit, 10)}` : ""}`,
  );
  return rows;
}

async function markRecovered(client, email) {
  await client.query(
    `UPDATE zapspy_owed_credits SET recovered_at = NOW()
      WHERE lower(email) = lower($1) AND claimed_at IS NULL AND recovered_at IS NULL`,
    [email],
  );
}

// ==================== CLI ====================

function isValidEmail(e) {
  if (!e || typeof e !== "string") return false;
  const s = e.trim();
  if (s.length < 6 || s.length > 254) return false;
  if (/[\s,"':;()\[\]\\]/.test(s)) return false;
  return /^[^@]+@[^@]+\.[a-z]{2,}$/i.test(s);
}

async function main() {
  requireEnv();
  const [cmd, ...rest] = process.argv.slice(2);

  if (cmd === "count") {
    const client = db();
    console.log("[count] connecting to DB...");
    await client.connect();
    console.log("[count] connected, querying...");
    const rows = await fetchAudience(client, null);
    const cr = rows.reduce((a, r) => a + Number(r.credits), 0);
    console.log(`Audiência pendente: ${rows.length} compradores | ${cr.toLocaleString("pt-BR")} créditos`);
    await client.end();
    return;
  }

  if (cmd === "assets") {
    console.log("Criando/recuperando assets no ActiveCampaign...");
    const a = await createAssets();
    console.log("OK:", JSON.stringify({ listId: a.listId, messageId: a.messageId, campaignId: a.campaignId }));
    return;
  }

  if (cmd === "test") {
    const email = rest.find((x) => !x.startsWith("--"));
    const credits = parseInt(rest.find((x) => /^\d+$/.test(x)) || "22500", 10);
    if (!email) { console.error("uso: test <email> [credits]"); process.exit(1); }
    let assets = loadAssets();
    if (!assets.campaignId) { console.log("assets ausentes, criando..."); assets = await createAssets(); }
    console.log(`Enviando teste para ${email} (${credits} créditos)...`);
    await sendOne(email, credits, assets);
    console.log("Teste enviado. Confira a caixa (assunto, número e botão).");
    return;
  }

  if (cmd === "send") {
    const confirm = rest.includes("--confirm");
    const limIdx = rest.indexOf("--limit");
    const limit = limIdx >= 0 ? rest[limIdx + 1] : null;
    let assets = loadAssets();
    if (!assets.campaignId) {
      if (!confirm) { console.log("assets ausentes — rode `assets` ou `test` antes, ou use --confirm."); return; }
      assets = await createAssets();
    }
    const client = db(); await client.connect();
    const audience = (await fetchAudience(client, limit)).filter((r) => isValidEmail(r.email));
    const cr = audience.reduce((a, r) => a + Number(r.credits), 0);
    console.log(`Audiência: ${audience.length} compradores | ${cr.toLocaleString("pt-BR")} créditos`);

    if (!confirm) {
      console.log("DRY-RUN (nada enviado). Prévia dos 5 primeiros:");
      audience.slice(0, 5).forEach((r) => {
        const m = r.email.replace(/^(..)[^@]*/, "$1***");
        console.log(`  ${m}  ${Number(r.credits).toLocaleString("en-US")} créditos`);
      });
      console.log("Para disparar: node scripts/owed-recovery.mjs send --confirm");
      await client.end();
      return;
    }

    let ok = 0, fail = 0;
    for (const r of audience) {
      try {
        await sendOne(r.email, r.credits, assets);
        await markRecovered(client, r.email);
        ok++;
        if (ok % 20 === 0) console.log(`  ...${ok} enviados`);
      } catch (e) {
        fail++;
        console.log(`  FALHA ${r.email}: ${e.message}`);
      }
      await new Promise((res) => setTimeout(res, 450));
    }
    console.log(`Concluído: ${ok} enviados, ${fail} falhas.`);
    await client.end();
    return;
  }

  console.log("uso: count | assets | test <email> [credits] | send [--confirm] [--limit N]");
}

main().catch((e) => { console.error("ERRO:", e.message); process.exit(1); });
