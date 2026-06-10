# conteudo-pablolorran

Servidor estático **isolado** para hospedar os PDFs/HTMLs da mentoria em `conteudo.pablolorran.com.br`.

> ⚠️ Este projeto é **separado** do `mentoria-aplicacao`. Eles **não compartilham nada** — repositório próprio, deploy próprio, subdomínio próprio. Mexer aqui **NÃO afeta** o `mentoria.pablolorran.com.br` que está em produção.

---

## O que tem aqui

```
deploy-conteudo/
├── public/
│   ├── index.html         ← PDF Lite (lead magnet, PÚBLICO)
│   └── completo.html      ← PDF Full (alunos, PROTEGIDO)
├── server.js              ← Express + Basic Auth/token opcional
├── package.json
├── railway.json           ← config do Railway
├── .env.example           ← variáveis de ambiente
└── .gitignore
```

---

## Rotas

| URL                                   | Acesso                                   |
| ------------------------------------- | ---------------------------------------- |
| `/`                                   | Público (PDF Lite — lead magnet)         |
| `/completo` ou `/completo?t=TOKEN`    | Protegido (PDF Full — alunos)            |
| `/health`                             | Health check do Railway                  |

---

## Deploy passo a passo

### Passo 1 — Copiar para uma pasta NOVA fora do projeto atual

Esse projeto **não pode ficar dentro do `zapspy-funnel-backend`** quando você for subir pro GitHub, porque o `zapspy-funnel-backend` já é um repositório git. Copie a pasta toda para um lugar limpo:

```bash
cp -r /Users/pablolorran/Desktop/zapspy-funnel-backend/mentoria/deploy-conteudo \
      /Users/pablolorran/Desktop/conteudo-pablolorran

cd /Users/pablolorran/Desktop/conteudo-pablolorran
```

### Passo 2 — Inicializar git e criar repositório novo no GitHub

```bash
cd /Users/pablolorran/Desktop/conteudo-pablolorran
git init -b main
git add .
git commit -m "feat: setup inicial do servidor de conteúdo da mentoria"
```

Crie um **repositório novo** no GitHub (privado recomendado):
👉 [https://github.com/new](https://github.com/new)

- **Repository name**: `conteudo-pablolorran`
- **Visibility**: Private
- **NÃO** marque "Add a README" (já temos)

Depois conecte e faça push:

```bash
git remote add origin https://github.com/oplorran/conteudo-pablolorran.git
git push -u origin main
```

### Passo 3 — Criar serviço novo no Railway

1. Vá em [https://railway.app/new](https://railway.app/new)
2. Clique em **"Deploy from GitHub repo"**
3. Selecione `oplorran/conteudo-pablolorran`
4. Railway detecta Node.js automaticamente e roda `npm start`
5. Aguarde o primeiro deploy (1-2 min)

> ⚠️ **NÃO** adicione esse serviço ao mesmo "Project" do `mentoria-aplicacao`. Crie um **Project novo** no Railway pra ficar isolado de verdade. Se cair tudo, um não derruba o outro.

### Passo 4 — Configurar variáveis de ambiente no Railway

No painel do serviço novo, aba **Variables** → **Add Variable**:

**Mínimo recomendado** (proteção do PDF Full por token):

```
FULL_TOKEN=cole-aqui-um-token-aleatorio-longo-tipo-32-caracteres
```

Gere um token forte:

```bash
openssl rand -hex 24
# saída exemplo: 7b2e9f4a8c3d1e5f0a7b2c9d3e8f1a4b6c5d2e9f8a3b1c7e
```

**Alternativa (mais "profissional", popup de senha):**

```
FULL_USERNAME=aluno
FULL_PASSWORD=SuaSenhaForte!2026
```

> Você pode usar **os dois ao mesmo tempo**: o token serve pra link direto sem fricção, e o Basic Auth serve como proteção adicional pra quem tenta acessar `/completo` sem token.

### Passo 5 — Apontar `conteudo.pablolorran.com.br` para o Railway

#### 5.1 No Railway:

1. Aba **Settings** → **Networking** → **Public Networking** → **Custom Domain**
2. Digite: `conteudo.pablolorran.com.br`
3. Railway mostra um valor tipo `xxxx.up.railway.app` para você apontar via CNAME

#### 5.2 No painel DNS do `pablolorran.com.br`:

Vá no provedor onde você comprou o domínio (Hostinger? Registro.br? GoDaddy?). Adicione:

| Tipo  | Nome      | Valor                       | TTL  |
| ----- | --------- | --------------------------- | ---- |
| CNAME | `conteudo`| `xxxx.up.railway.app`       | 3600 |

> ⚠️ **NÃO** mexa no DNS do `mentoria` que já está rodando. Adicione APENAS o CNAME novo `conteudo`.

Espere 5-30 min para propagação DNS. Pra checar:

```bash
dig conteudo.pablolorran.com.br +short
```

### Passo 6 — Confirmar funcionamento

Abra no navegador:

- **https://conteudo.pablolorran.com.br/** → deve abrir o PDF Lite (lead magnet)
- **https://conteudo.pablolorran.com.br/completo?t=SEU_TOKEN** → deve abrir o PDF Full
- **https://conteudo.pablolorran.com.br/completo** (sem token) → deve dar 403

Pronto. Domínio próprio, HTTPS automático (Railway emite cert Let's Encrypt), zero impacto no `mentoria-aplicacao`.

---

## Como usar no dia a dia

### Para o PDF Lite (lead magnet)

Use o link cru no Instagram bio, stories, anúncios, etc:

```
https://conteudo.pablolorran.com.br/
```

A pessoa abre direto, lê o PDF no navegador (responsivo, mobile-friendly), e tem CTA pra mentoria no final.

### Para o PDF Full (alunos)

Quando alguém entra na mentoria, envia o link com token:

```
https://conteudo.pablolorran.com.br/completo?t=SEU_TOKEN
```

Se quiser **trocar o token** (revogar acessos antigos):

1. Gera novo token: `openssl rand -hex 24`
2. Vai no Railway → Variables → atualiza `FULL_TOKEN`
3. Railway redeploy automático em ~30s
4. Reenvia o link novo só pros alunos atuais

> Para uma mentoria com até 50-100 alunos, isso resolve perfeitamente. Acima disso, vale evoluir pra tokens individuais por aluno (1 token por pessoa) — a gente faz no futuro se precisar.

---

## Atualizar conteúdo no futuro

Quando você quiser mudar o PDF (corrigir um número, adicionar uma seção):

```bash
cd /Users/pablolorran/Desktop/conteudo-pablolorran
# edita public/index.html ou public/completo.html
git add public/
git commit -m "update: ajusta CPA na seção financeira"
git push
```

Railway redeploya automático em ~1 min.

---

## Custo

- **Railway**: free tier costuma cobrir tráfego baixo (até ~5GB/mês). Se você tiver tráfego alto vindo dos stories/reels, pode chegar perto do limite. O plano **Hobby** ($5/mês) cobre projetos pequenos com folga.
- **Domínio**: já pago.
- **GitHub**: gratuito (privado).

---

## Rodar local (teste antes do deploy)

```bash
cd /Users/pablolorran/Desktop/conteudo-pablolorran
npm install
PORT=3000 FULL_TOKEN=teste123 node server.js
```

Abre:
- http://localhost:3000/ (lite)
- http://localhost:3000/completo?t=teste123 (full)

---

## Por que isolado?

- **Lançamento da mentoria está rodando**, com pessoas preenchendo formulário em `mentoria.pablolorran.com.br`. Qualquer alteração nesse projeto = risco de cair.
- **Repo separado** = se você por acaso quebrar algo no `conteudo`, o `mentoria` continua intocado.
- **Project Railway separado** = se um serviço travar, o outro continua online.
- **Subdomínio separado** = DNS independente, certs SSL independentes, métricas independentes.

É a estratégia mais segura possível. ✅
