# Proxy Pro-Social (contorno CORS)

A API Pro-Social da RapidAPI envia headers CORS inválidos, bloqueando chamadas do navegador. O proxy local resolve isso.

## Uso

1. **Inicie o proxy** (em um terminal):
   ```
   node proxy-server.js
   ```

2. **Inicie o servidor do app** (em outro terminal):
   ```
   npx serve .
   ```
   Ou: `python -m http.server 3000`

3. Acesse: http://localhost:3000

O app detecta automaticamente quando está em localhost e usa o proxy (porta 3001).
