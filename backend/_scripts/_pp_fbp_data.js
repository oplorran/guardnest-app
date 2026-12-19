// fb.1.<epoch_ms>.<random> -> quando o _fbp foi criado (1o toque do visitante)
const pares = {
    'venda 1 (Hub AI, PPA269KQ)': 'fb.1.1797513287065.733241618623655175',
};
for (const [rotulo, v] of Object.entries(pares)) {
    const ms = Number(String(v).split('.')[2]);
    console.log(rotulo, '->', new Date(ms).toISOString(), `(${Math.round((Date.now() - ms) / 60000)} min atras)`);
}
