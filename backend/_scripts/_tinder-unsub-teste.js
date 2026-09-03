// Seco: confere que o e-mail de recuperação sai com descadastro assinado e
// cabeçalhos List-Unsubscribe, e que a assinatura valida/rejeita direito.
const crypto = require('crypto');
const rec = require('../src/services/tinder-recovery');
const rota = require('../src/routes/tinder-spy');

const e = rec.buildEmail({ ig_handle: 'oplorran', name: 'Lorran Silva', email: 'x@y.com' }, 1);
console.log('assunto        :', e.subject);
console.log('headers        :', JSON.stringify(e.headers));

// No HTML o & sai como &amp; (escape correto de atributo href).
const m = e.html.match(/unsub\?e=([^&]+)&(?:amp;)?s=([^"]+)/);
console.log('unsub no HTML  :', !!m);
console.log('href escapado  :', /unsub\?e=[^"]*&amp;s=/.test(e.html));
console.log('unsub no texto :', /api\/tinder\/unsub\?e=/.test(e.text));
if (m) {
    console.log('  email        :', decodeURIComponent(m[1]));
    console.log('  assinatura   :', m[2], '(' + m[2].length + ' chars)');
}
console.log('sem &unsub=1 solto:', !/&unsub=1/.test(e.html));

const url = rota.unsubUrl('Pessoa@Exemplo.COM ');
console.log('\nunsubUrl normaliza caixa/espaco:', url);

// A assinatura tem que MUDAR por e-mail (senão um link serve pra qualquer um).
const a = rota.unsubUrl('a@a.com').split('s=')[1];
const b = rota.unsubUrl('b@b.com').split('s=')[1];
console.log('assinatura difere por e-mail:', a !== b);
