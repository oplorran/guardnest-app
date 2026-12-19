'use strict';
const fs = require('fs');
const path = require('path');
const t = fs.readFileSync(path.join(__dirname, '..', '..', '.env'), 'utf8');
const m = t.match(/^AFILIADOS_KEY\s*=\s*(.+)$/m);
const K = m ? m[1].trim().replace(/^['"]|['"]$/g, '') : 'dfNxCJFQb59Z';
(async () => {
    const r = await fetch('https://guardnest-app.cupulaserver.online/afiliados-paggins/', {
        headers: { Cookie: 'afl_pg_ok=' + K },
    });
    const h = await r.text();
    console.log('status', r.status, '| tem popup:', h.includes('ppOverlay'),
        '| tem catalogo:', h.includes('catalogo-produtos'),
        '| url api:', h.includes('/afiliados-paggins/api/catalogo-produtos'));
})();
