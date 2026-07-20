# Backend PHP - API Pro-Social

O proxy da API RapidAPI Pro-Social foi convertido de Node.js para PHP, permitindo hospedagem em servidores com suporte a PHP (maioria das hospedagens compartilhadas).

## Estrutura

```
api/
├── config.php          # Credenciais e helper (não acessível via HTTP)
├── userid.php          # GET ?username=X
├── userinfo.php        # GET ?userid=X
├── userposts.php       # GET ?userid=X&max_id=opcional
├── userinfo_username.php  # GET ?username=X&safe_url=opcional
├── userfollowers.php   # GET ?username_or_id=X&max_id=opcional
├── proxy-img.php       # GET ?url=ENCODED_URL (proxy de imagens)
├── index.php           # Health check
└── .htaccess           # Protege config.php
```

## Requisitos

- PHP 7.4+ (extensão cURL habilitada)
- Hospedagem com suporte a PHP (Apache/Nginx)

## Deploy

1. Envie toda a pasta do projeto (incluindo `api/`) para o servidor via FTP ou painel
2. Certifique-se de que os arquivos PHP estão na pasta `api/`
3. O frontend em `js/instagram-api.js` detecta automaticamente:
   - **Produção:** usa `/api/*.php` (mesma origem)
   - **Localhost com Node:** usa `http://localhost:3001/api/*` (se proxy Node estiver rodando)

## Desenvolvimento local com PHP

Para testar localmente com PHP (XAMPP, Laragon, php -S):

```bash
# Na raiz do projeto
php -S localhost:8000
```

Acesse `http://localhost:8000` - o frontend usará `/api/*.php` automaticamente (mesma origem).

## Segurança

- **config.php** está bloqueado via `.htaccess` (não acessível via navegador)
- Para produção, considere mover a `RAPIDAPI_KEY` para variável de ambiente
- CORS está liberado (`*`) - restrinja em produção se necessário

## Teste

Acesse `https://seusite.com/api/` - deve retornar "Pro-Social API (PHP) OK"
