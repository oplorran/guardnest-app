const c = require('crypto');
const fs = require('fs');
const b = fs.readFileSync('backend/_scripts/_pp_body_teste.json', 'utf8');
const seed = '83f1010d63142e93207d446ba687b6a2';
const t = '1797621616';
const alvo = 'a173fc8732dac923a0cfbc78878992eb943e2a32a211bc18c1bd8cf6cac70f1b';

const cands = {
    'ts.body.seed': t + '.' + b + seed,
    'ts+body': t + b,
    'timestamp.body.seed': t + '.' + b + '.' + seed,
    'seed.ts.body': seed + t + b,
    'body': b,
    'body+seed': b + seed,
    'ts:body': t + ':' + b,
    'JSON(ts.body)': JSON.stringify(t + '.' + b),
};

for (const [k, v] of Object.entries(cands)) {
    const h = c.createHmac('sha256', seed).update(v).digest('hex');
    console.log(h === alvo ? 'ACHOU' : 'nao  ', k, h.slice(0, 16));
}
