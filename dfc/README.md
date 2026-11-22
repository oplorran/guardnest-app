# Funil Vireon (dfc)

App Next.js do funil Vireon (quiz → oferta → pós-compra), agora dentro do guard.

## Como é servido

Não roda runtime Next. O app é exportado como **HTML estático** (`output: "export"`)
e o `backend/server.js` publica o resultado em `/dfc` via `express.static`:

```js
app.use('/dfc', express.static(path.join(__dirname, '..', 'dfc', 'out'), staticOpts));
```

O `basePath` é fixo em `next.config.mjs` porque o build é **commitado** — o Render
só faz `cd backend && npm install`, nunca builda o Next.

## Idiomas

Três: **EN**, **PT** e **ES**, com os dicionários completos. O idioma é escolhido
no cliente (`LanguageProvider` + `localStorage`) e a URL é única — não existe
segmento por idioma. O padrão é `en`.

## Rebuild

Depois de qualquer alteração no conteúdo:

```bash
cd dfc
npm install          # só na primeira vez
npm run build        # regenera ./out
git add out          # o out/ É versionado
```

## Rotas dinâmicas no estático

O export não conhece ids criados em runtime (convites, itens do admin), então
cada rota dinâmica emite um param sentinela `_`. O backend mapeia `/_/` para o
`index.html` da rota e o componente lê o id real do pathname
(`lib/use-runtime-params.ts`). As rotas do funil (categorias, itens, programas,
dias, aulas, receitas, módulos) são pré-geradas no build a partir dos dados em
`lib/static-params.ts`.

## Navegação

`<Link>`, `<Image>` e `router.push` já recebem o `basePath` do Next. Tags cruas
(`<a href>`, `<form action>`, `<img src>`) usam `withBase()` de `lib/base-path.ts`.
