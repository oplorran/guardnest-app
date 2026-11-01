'use strict';
// Prova externa: os endpoints que estavam abertos rejeitam agora? E o webhook
// de recarga recusa POST sem token? Nenhuma chamada aqui credita nada.
const C = 'https://zapspy-console.onrender.com';
const F = 'https://api.zappdetect.com';

async function bate(nome, url, opts, esperado) {
    try {
        const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
        const txt = (await r.text().catch(() => '')).slice(0, 90).replace(/\s+/g, ' ');
        const ok = esperado.includes(r.status);
        console.log('   ' + (ok ? 'OK  ' : 'ATENCAO ') + String(r.status).padEnd(5) +
            nome.padEnd(42) + txt);
    } catch (e) {
        console.log('   ERRO    ' + nome.padEnd(42) + e.message);
    }
}

(async () => {
    console.log('\n— sem credencial nenhuma (esperado: 401/403/405)');
    await bate('POST /api/monitor/tick', C + '/api/monitor/tick?limit=1', { method: 'POST' }, [401]);
    await bate('GET  /api/monitor/tick', C + '/api/monitor/tick', {}, [405]);
    await bate('POST /api/analysis/recover', C + '/api/analysis/recover?limit=1', { method: 'POST' }, [401]);
    await bate('POST /api/lia/analyze', C + '/api/lia/analyze?limit=1', { method: 'POST' }, [401]);
    await bate('GET  /api/lia/analyze', C + '/api/lia/analyze', {}, [405]);

    console.log('\n— webhook de recarga SEM o campo token (esperado: 403)');
    const corpo = JSON.stringify({ sale_status_enum: 2, customer: { email: 'ninguem@exemplo-invalido.test' } });
    await bate('POST console /api/recharge/webhook', C + '/api/recharge/webhook',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo }, [403]);
    await bate('POST funil /webhook/perfectpay', F + '/webhook/perfectpay',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo }, [403]);

    console.log('\n— com token errado (esperado: 401/403)');
    await bate('POST /api/monitor/tick (bearer falso)', C + '/api/monitor/tick?limit=1',
        { method: 'POST', headers: { Authorization: 'Bearer nao-sou-o-token' } }, [401]);
})();
