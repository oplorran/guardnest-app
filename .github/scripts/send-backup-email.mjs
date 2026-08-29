// Envia os backups baixados (pasta ./out) por e-mail via Resend, como anexos.
// Usado pelo workflow daily-backup.yml. Não lança em falha "leve" (sem key/arquivos):
// apenas pula, pra não derrubar o job — o artifact do GitHub já é a cópia principal.
import fs from 'node:fs';
import path from 'node:path';

const KEY = process.env.RESEND_API_KEY;
const FROM = process.env.RESEND_FROM || 'ZapSpy.ai <acesso@xaimonitor.com>';
const TO = (process.env.BACKUP_EMAIL || 'opablolorran@gmail.com')
  .split(',').map((s) => s.trim()).filter(Boolean);

if (!KEY) { console.log('sem RESEND_API_KEY — pulando e-mail (artifact já guardado).'); process.exit(0); }

const dir = 'out';
const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile()) : [];
if (!files.length) { console.log('sem arquivos em ./out — pulando e-mail.'); process.exit(0); }

const attachments = files.map((f) => ({
  filename: f,
  content: fs.readFileSync(path.join(dir, f)).toString('base64'),
}));

const stamp = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date());

const resp = await fetch('https://api.resend.com/emails', {
  method: 'POST',
  headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    from: FROM,
    to: TO,
    subject: `✅ Backup ZapSpy + Mentoria — ${stamp}`,
    text:
      'Backup diário em anexo (funil: leads + vendas; mentoria: aplicações).\n' +
      `Arquivos: ${files.join(', ')}\n\n` +
      'Também disponível como artifact no GitHub Actions (retido 30 dias).',
    attachments,
  }),
});

const body = await resp.text();
console.log('Resend HTTP', resp.status, body.slice(0, 300));
if (!resp.ok) process.exit(1);
console.log('E-mail de backup enviado para:', TO.join(', '));
