// Exercita o cadastro multi-checkout: par de códigos, grupo e busca pelos dois.
const BASE = 'http://localhost:3999';

async function api(rota, opts = {}) {
    const r = await fetch(BASE + rota, opts);
    let corpo = null;
    try { corpo = await r.json(); } catch { corpo = { _naoJson: true }; }
    return { status: r.status, corpo };
}

(async () => {
    const login = await api('/api/admin/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASS }),
    });
    console.log('login', login.status, login.corpo && login.corpo.token ? 'token OK' : JSON.stringify(login.corpo));
    const token = login.corpo && login.corpo.token;
    if (!token) return;
    const auth = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };

    const prods = await api('/api/admin/afiliados/paggins/produtos', { headers: auth });
    const lista = (prods.corpo && prods.corpo.produtos) || [];
    console.log('produtos disponiveis:', lista.length);
    const ids = lista.slice(0, 2).map((p) => p.id);
    if (!ids.length) { console.log('sem produto para testar'); return; }

    const email = 'teste.multicheckout@example.com';
    const PG = 'TESTE9X42';
    const PP = 'PPATESTE9X';

    const cad = await api('/api/admin/afiliados/paggins/cadastrar', {
        method: 'POST', headers: auth,
        body: JSON.stringify({ nome: 'Teste Multi', email, codigo: PG, codigo_outro: PP, produto_ids: ids }),
    });
    console.log('cadastrar ->', cad.status, JSON.stringify(cad.corpo));

    for (const c of [PG, PP]) {
        const g = await api('/api/admin/afiliados/paggins/afiliado/' + c + '/produtos', { headers: auth });
        console.log('buscar', c, '->', g.status, JSON.stringify(g.corpo && {
            ok: g.corpo.ok, produtos: (g.corpo.produtos || []).length,
            codigos: g.corpo.codigos, email: g.corpo.email,
        }));
    }

    const inval = await api('/api/admin/afiliados/paggins/cadastrar', {
        method: 'POST', headers: auth,
        body: JSON.stringify({ email: 'x@y.com', codigo: PG, codigo_outro: 'NAOEPPA', produto_ids: ids }),
    });
    console.log('PP invalido ->', JSON.stringify(inval.corpo));
})();
