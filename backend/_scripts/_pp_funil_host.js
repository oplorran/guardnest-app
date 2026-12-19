const HOSTS = ['infidelit.com', 'cashlot.pro'];
const CAMINHOS = [
    ['cashclub', '/csc/'],
    ['instagram', '/aff/insta-stalker/en/'],
];

(async () => {
    for (const [funil, caminho] of CAMINHOS) {
        for (const h of HOSTS) {
            const url = `https://${h}${caminho}`;
            try {
                const r = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'GuardNest/probe' } });
                const txt = await r.text();
                const marca = /cash club|insta|stalker|ringtone|scan/i.test(txt) ? 'conteudo' : 'vazio?';
                console.log(`${funil.padEnd(10)} ${h.padEnd(15)} -> ${r.status} len=${txt.length} ${marca}`);
            } catch (e) {
                console.log(`${funil.padEnd(10)} ${h.padEnd(15)} -> ERRO ${e.message}`);
            }
        }
    }
})();
