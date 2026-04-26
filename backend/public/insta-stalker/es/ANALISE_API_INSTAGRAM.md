# Análise: Como é feita a chamada na API para buscar dados do Instagram

## 📋 Visão Geral

O sistema utiliza a **RapidAPI - Pro-Social** para buscar dados de usuários do Instagram. Todas as chamadas são feitas através do arquivo `js/instagram-api.js`.

---

## 🔑 Configuração da API

### Base URL e Credenciais (Pro-Social)

```javascript
const PRO_SOCIAL_HOST = 'pro-social.p.rapidapi.com';
const RAPIDAPI_KEY = '7352a72a99msh5191c911d221cc6p1b28d7jsnfcece2b91934';
const RAPIDAPI_HOST = PRO_SOCIAL_HOST;
```

### Headers Necessários

Todas as requisições incluem os seguintes headers:

```javascript
const RAPIDAPI_HEADERS = {
    'X-RapidAPI-Key': RAPIDAPI_KEY,
    'X-RapidAPI-Host': RAPIDAPI_HOST,
    'Accept': 'application/json'
};
```

---

## 🚀 Fluxo de Busca de Dados

### 1. Busca Rápida do Perfil (`fetchProfileByUsername`)

**Endpoint utilizado:**
```
GET /v1/user/web_profile_info?username={username}
```

**Função:** `fetchProfileByUsername(username)`

**O que faz:**
- Busca informações básicas do perfil (rápido, para confirmação)
- Usa retry paralelo com múltiplas tentativas simultâneas
- Timeout máximo: 40 segundos

**Dados retornados:**
```javascript
{
    pk: "user_id",
    username: "nome_usuario",
    full_name: "Nome Completo",
    biography: "Bio do usuário",
    profile_pic_url: "URL da foto",
    is_verified: true/false,
    is_private: true/false,
    is_business: true/false,
    media_count: 123,
    follower_count: 456,
    following_count: 789
}
```

**Estrutura da resposta da API:**
```json
{
    "status": "ok",
    "user": {
        "id": "...",
        "username": "...",
        "full_name": "...",
        "biography": "...",
        "profile_pic_url_hd": "...",
        "profile_pic_url": "...",
        "is_verified": false,
        "is_private": false,
        "is_business": false,
        "media_count": 0,
        "follower_count": 0,
        "following_count": 0
    }
}
```

---

### 2. Busca Completa de Dados (`fetchCompleteData`)

**Função:** `fetchCompleteData(username)`

**O que faz:**
Busca TODOS os dados do usuário em paralelo:
1. Perfil completo
2. Lista de quem o usuário segue (following)
3. Posts/mídias do usuário

**Endpoints utilizados:**

#### a) Obter User ID (primeiro passo)
```
GET /v1/user/web_profile_info?username={username}
```
- Extrai o `user_id` necessário para outras chamadas
- Campos verificados: `user.id`, `user.pk`, `user.pk_id`

#### b) Buscar Perfil Completo (em paralelo)
```
GET /v2/user/by/username?username={username}
```

#### c) Buscar Following (quem o usuário segue)
```
GET /v2/user/following?user_id={user_id}
```

**Estrutura da resposta:**
```json
{
    "status": "ok",
    "response": {
        "users": [
            {
                "username": "...",
                "full_name": "...",
                "profile_pic_url": "...",
                "is_verified": false,
                "is_private": false
            }
        ]
    }
}
```

**Campos verificados (em ordem):**
- `response.users` (preferencial)
- `data`
- `followers`
- `results`
- Array direto

#### d) Buscar Posts/Mídias
```
GET /v1/user/medias?user_id={user_id}&amount=20
```

**Estrutura da resposta:**
- Array direto de mídias OU
- `{ data: [...] }` OU
- `{ posts: [...] }` OU
- `{ results: [...] }`

**Dados extraídos de cada post:**
```javascript
{
    id: "post_id",
    shortcode: "post_code",
    image_url: "URL da imagem",
    video_url: "URL do vídeo (se for vídeo)",
    is_video: true/false,
    caption: "Legenda do post",
    like_count: 123,
    comment_count: 45,
    taken_at: timestamp,
    media_type: 1 (foto) | 2 (vídeo) | 8 (carousel)
}
```

**Processamento de imagens:**
- Prioriza imagens com `p750x750` ou `s750x750` na URL
- Fallback para `dst-jpg`
- Suporta carousel (múltiplas imagens)
- Verifica campos: `image_versions`, `resources`, `thumbnail_url`, `image_url`

---

## 🔄 Sistema de Retry e Timeout

### `fetchWithParallelRetry`

**Estratégia:**
- Faz **2 requisições paralelas simultâneas** em cada tentativa
- Usa `Promise.race()` para pegar a primeira resposta válida
- Continua tentando até atingir o tempo máximo (40 segundos)
- Espera 2 segundos entre cada rodada de tentativas

**Lógica de validação:**
- Verifica se resposta tem `status: "ok"` e `user` válido
- Se erro 404 (usuário não encontrado), para imediatamente (erro fatal)
- Se outros erros, continua tentando

---

## 📸 Processamento de Fotos de Perfil

### Prioridade de campos verificados:

1. `profile_pic_url_hd` (alta resolução)
2. `profile_pic_url`
3. `profilePicUrl`
4. `profilePicUrlHd`
5. `profile_picture`
6. `profilePicture`
7. `profilePic`
8. `avatar`
9. `avatar_url`
10. `picture`
11. `picture_url`
12. `image`
13. `image_url`
14. Fallback: `./imagens/perfil-sem-foto.jpeg`

### Proxy de Imagens

**Função:** `getProxyImageUrl(imageUrl)`

- Aplica proxy para evitar CORS: `https://proxt-insta.projetinho-solo.workers.dev/?url={url}`
- Não aplica proxy em URLs locais (`./`, `/`, `../`)
- Não aplica proxy se já contém proxy

**Versão leve (para avatars):**
- Usa `images.weserv.nl` com tamanho reduzido (80x80px) e qualidade baixa (50%)

---

## 💾 Armazenamento Local

Os dados são salvos no `localStorage`:

### Chaves utilizadas:

1. **`instagram_profile`** - Perfil do usuário principal
   ```javascript
   {
       username: "...",
       full_name: "...",
       profile_pic_url: "...",
       biography: "...",
       is_private: false,
       is_verified: false,
       media_count: 0,
       follower_count: 0,
       following_count: 0,
       pk: "...",
       timestamp: 1234567890
   }
   ```

2. **`followers`** / **`instagram_followers`** / **`chaining_results`** - Lista de seguidores/seguindo
   ```javascript
   [
       {
           username: "...",
           full_name: "...",
           profile_pic_url: "...",
           is_verified: false,
           is_private: false
       }
   ]
   ```

3. **`feed_real_posts`** / **`instagram_posts`** - Posts do feed
   ```javascript
   [
       {
           post: {
               id: "...",
               image_url: "...",
               caption: "...",
               like_count: 0,
               comment_count: 0,
               taken_at: 1234567890
           },
           username: "...",
           full_name: "...",
           profile_pic_url: "..."
       }
   ]
   ```

4. **`userId`** / **`userPk`** / **`user_id`** - ID do usuário (para referência rápida)

---

## 🔍 Mapeamento de Dados

### Extração de Bio

```javascript
const biography = biographyWithEntities?.raw_text || 
                 userData.biography || 
                 userData.bio || 
                 userData.description || '';
```

### Contagem de Seguidores

```javascript
const followersCount = userData.edge_followed_by?.count || 
                     userData.follower_count || 
                     userData.followerCount || 
                     userData.followers || 0;
```

### Contagem de Posts

```javascript
const mediaCount = biographyWithEntities?.entities?.media_count || 
                 userData.media_count || 
                 userData.mediaCount || 
                 userData.posts_count || 0;
```

---

## ⚠️ Tratamento de Erros

### Erros Fatais (param imediatamente):
- HTTP 404 (usuário não encontrado)
- Erro com mensagem "not found" ou "não encontrado"

### Erros Não-Fatais (continua tentando):
- Timeout de rede
- Erro HTTP 5xx
- Erro de parse JSON
- Outros erros de rede

---

## 📊 Resumo dos Endpoints (Pro-Social)

| Endpoint | Método | Parâmetros | Retorna |
|----------|--------|------------|---------|
| `/userid/` | GET | `username` | `{ status, data: user_id }` |
| `/userinfo/` | GET | `userid` | `{ user: {...} }` |
| `/userposts/` | GET | `userid`, `max_id` (opcional) | `{ items, more_available, next_max_id }` |
| `/userfollowers/` | GET | `username_or_id` | `{ data: { items, count } }` |

---

## 🎯 Fluxo Completo de Uso

```javascript
// 1. Busca rápida (para confirmação)
const profile = await fetchProfileByUsername('username');

// 2. Busca completa (em background)
const completeData = await fetchCompleteData('username');
// Retorna:
// {
//     perfil_buscado: { ... },
//     lista_perfis_publicos: [ ... ],
//     posts: [ ... ]
// }
```

---

## 🔐 Segurança

- API Key está exposta no código (considerar mover para variáveis de ambiente)
- Todas as requisições usam HTTPS
- Timeout configurado para evitar requisições infinitas
- Validação de dados antes de salvar no localStorage

---

## 📝 Observações Importantes

1. **Username sempre limpo:** Remove `@` do início e espaços
2. **Case-insensitive:** Comparação de username ignora maiúsculas/minúsculas
3. **Múltiplos fallbacks:** Código tenta vários campos para garantir compatibilidade
4. **Processamento paralelo:** Busca de dados completos usa `Promise.allSettled()` para paralelismo
5. **Validação robusta:** Verifica múltiplas estruturas de resposta da API

