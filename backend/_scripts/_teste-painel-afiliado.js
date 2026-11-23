// Como o painel do afiliado se comporta com o par de códigos gravado.
const BASE = 'http://localhost:3999';

async function post(rota, corpo) {
    const r = await fetch(BASE + rota, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(corpo),
    });
    return { status: r.status, corpo: await r.json().catch(() => ({})) };
}

(async () => {
    for (const c of ['TESTE9X42', 'PPATESTE9X']) {
        const r = await post('/afiliados-paggins/api/links', {
            code: c, email: 'teste.multicheckout@example.com', plataforma: 'paggins',
        });
        const entradas = r.corpo.entradas || [];
        const funis = {};
        for (const e of entradas) funis[e.f] = (funis[e.f] || 0) + 1;
        console.log('painel PAGGINS', c, '->', r.status, 'ok=' + r.corpo.ok,
            'motivo=' + (r.corpo.motivo || '-'), 'entradas=' + entradas.length, JSON.stringify(funis));
    }
    for (const c of ['TESTE9X42', 'PPATESTE9X']) {
        const r = await post('/afiliados/api/links', {
            code: c, email: 'teste.multicheckout@example.com', plataforma: 'perfectpay',
        });
        const entradas = r.corpo.entradas || [];
        const funis = {};
        for (const e of entradas) funis[e.f] = (funis[e.f] || 0) + 1;
        console.log('painel PERFECTPAY', c, '->', r.status, 'ok=' + r.corpo.ok,
            'motivo=' + (r.corpo.motivo || '-'), 'entradas=' + entradas.length, JSON.stringify(funis));
    }
})();
