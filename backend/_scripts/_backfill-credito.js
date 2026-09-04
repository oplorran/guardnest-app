/**
 * Recupera as vendas de crédito/Console Boost que o postback recebeu mas nunca
 * gravou (guarda que encerrava antes do INSERT — ver 20440136).
 *
 * Fonte: export da PerfectPay em xlsx. O postback_logs tem o evento mas NÃO tem
 * o e-mail do comprador, e sem e-mail a linha não serve para contar comprador
 * único nem para cruzar com lead — por isso a reconstrução vem do relatório.
 *
 * Uso:
 *   node _scripts/_backfill-credito.js <arquivo.xlsx> [...outros] [--aplicar]
 *
 * Sem --aplicar roda em simulação e não escreve nada.
 */
const path = require('path');
const XLSX = require('xlsx');
const { Client } = require('pg');

// Client próprio em vez do pool da app: o pool só liga SSL no ambiente do Render,
// e este script também roda da máquina local contra o banco de produção.
const pool = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
});

const EH_CREDITO = /console boost|credit|crédit|crédito|crediti/i;

// Status do relatório -> vocabulário da nossa tabela (mesmo que o postback usa).
const STATUS = {
    'Aprovado': 'approved',
    'Rejeitado': 'rejected',
    'Cancelado': 'cancelled',
    'Charge Back': 'chargeback',
    'ChargeBack Solicitado': 'chargeback',
    'Em disputa': 'chargeback',
    'Devolvida': 'refunded',
    'Aguardando reembolso': 'refund_pending',
    'Expirado': 'expired',
    'Em revisão (Antifraude)': 'review',
    'Aguardando pagamento': 'pending',
};

// "1.234,56" (pt-BR) -> 1234.56
function valor(v) {
    if (v == null) return null;
    const n = parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
    return isNaN(n) ? null : n;
}

// "04/09/2026 17:24:07" em BRT -> Date
function quando(v) {
    const m = String(v || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/);
    if (!m) return null;
    const [, d, mes, ano, hh = '00', mm = '00', ss = '00'] = m;
    const dt = new Date(`${ano}-${mes}-${d}T${hh}:${mm}:${ss}-03:00`);
    return isNaN(dt.getTime()) ? null : dt;
}

async function main() {
    const args = process.argv.slice(2);
    const aplicar = args.includes('--aplicar');
    const arquivos = args.filter((a) => a.endsWith('.xlsx'));
    if (!arquivos.length) {
        console.log('Informe ao menos um .xlsx. Nada foi feito.');
        process.exit(1);
    }

    await pool.connect();

    let linhas = [];
    for (const a of arquivos) {
        const wb = XLSX.readFile(path.resolve(a));
        linhas = linhas.concat(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null }));
    }
    console.log(`${linhas.length.toLocaleString('pt-BR')} linhas lidas de ${arquivos.length} arquivo(s)`);

    const candidatas = [];
    let semCodigo = 0, statusDesconhecido = new Set();
    for (const r of linhas) {
        if (!EH_CREDITO.test(String(r.Produto || ''))) continue;
        if (!r.CódigoTransação) { semCodigo++; continue; }
        const st = STATUS[r.Status];
        if (!st) { statusDesconhecido.add(r.Status); continue; }
        candidatas.push({
            id: `PP_${r.CódigoTransação}`,
            email: r.EmailCliente || null,
            nome: r.NomeCliente || null,
            produto: r.Produto,
            valor: valor(r.ValorVenda),
            status: st,
            statusOrig: r.Status,
            criado: quando(r.DataVenda),
            fonte: /^CU\d/i.test(String(r.Produto)) ? 'credit_upsell' : 'credit_recharge',
        });
    }
    console.log(`${candidatas.length.toLocaleString('pt-BR')} transações de crédito no relatório`);
    if (semCodigo) console.log(`  ${semCodigo} ignoradas por não ter código de transação`);
    if (statusDesconhecido.size) console.log(`  status não mapeado (ignorado): ${[...statusDesconhecido].join(', ')}`);

    // Quais já existem no banco — só interessa inserir o que falta.
    const ids = candidatas.map((c) => c.id);
    const existentes = new Set();
    const LOTE_CONSULTA = 5000;
    for (let i = 0; i < ids.length; i += LOTE_CONSULTA) {
        const { rows } = await pool.query(
            'SELECT transaction_id FROM transactions WHERE transaction_id = ANY($1::text[])',
            [ids.slice(i, i + LOTE_CONSULTA)],
        );
        for (const r of rows) existentes.add(r.transaction_id);
    }
    const faltando = candidatas.filter((c) => !existentes.has(c.id));

    console.log(`\n  já no banco: ${existentes.size.toLocaleString('pt-BR')}`);
    console.log(`  faltando:    ${faltando.length.toLocaleString('pt-BR')}`);

    const porStatus = {};
    let receita = 0;
    for (const f of faltando) {
        porStatus[f.status] = (porStatus[f.status] || 0) + 1;
        if (f.status === 'approved') receita += f.valor || 0;
    }
    console.log('\n  o que seria inserido:');
    for (const [k, v] of Object.entries(porStatus).sort((a, b) => b[1] - a[1])) {
        console.log(`    ${k.padEnd(16)}${String(v).padStart(6)}`);
    }
    console.log(`    receita aprovada recuperada: US$ ${receita.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

    if (!aplicar) {
        console.log('\n  SIMULAÇÃO — nada foi escrito. Rode com --aplicar para gravar.');
        await pool.end();
        return;
    }

    let ok = 0, erro = 0;
    const LOTE = 200;
    for (let i = 0; i < faltando.length; i += LOTE) {
        const lote = faltando.slice(i, i + LOTE);
        for (const f of lote) {
            try {
                await pool.query(
                    `INSERT INTO transactions (
                        transaction_id, email, name, product, value,
                        monetizze_status, status, raw_data, funnel_source, created_at
                     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10, NOW()))
                     ON CONFLICT (transaction_id) DO NOTHING`,
                    [
                        f.id, f.email, f.nome, f.produto, f.valor,
                        // marca a origem da linha: veio de resgate, não de postback ao
                        // vivo. Coluna é varchar(10), daí o rótulo curto — a origem
                        // completa fica em raw_data.
                        'backfill', f.status,
                        JSON.stringify({ origem: 'backfill_relatorio_perfectpay', statusOriginal: f.statusOrig }),
                        f.fonte, f.criado,
                    ],
                );
                ok++;
            } catch (e) {
                erro++;
                if (erro <= 5) console.log(`    falhou ${f.id}: ${e.message}`);
            }
        }
        process.stdout.write(`\r  gravadas ${ok}/${faltando.length}...`);
    }
    console.log(`\n\n  inseridas: ${ok}   falhas: ${erro}`);
    await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
