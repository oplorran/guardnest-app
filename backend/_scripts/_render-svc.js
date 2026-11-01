'use strict';
const j = require('C:/dev/_svc.json');
for (const x of j) {
    const s = x.service || x;
    console.log('   ' + s.id.padEnd(32) + String(s.name).padEnd(26) + (s.serviceDetails?.url || s.type || ''));
}
