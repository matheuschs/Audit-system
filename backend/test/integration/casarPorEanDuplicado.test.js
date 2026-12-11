import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { pool, query } from '../../src/config/database.js';
import { casarPorEan } from '../../src/services/importacao/importacaoService.js';
import { limparMassaDeTeste } from '../limpeza.js';

/**
 * Importação de saldo com o EAN na coluna "Codigo" (18/11/2026): o SKU curto
 * existe no cadastro, mas o EAN é código de barras de um produto cujo código é
 * o próprio EAN. A linha tem de ir para esse produto — é nele que a bipagem cai.
 */

const produtos = [];

function eanCom(referencia) {
  const base = `200${String(Math.floor(Math.random() * 9000) + 1000)}${referencia}`;
  let soma = 0;
  for (let i = 0; i < 12; i += 1) soma += Number(base[i]) * (i % 2 ? 3 : 1);
  return base + ((10 - (soma % 10)) % 10);
}

let ean;
let sku;

before(async () => {
  // Referência de 5 dígitos que não seja SKU de ninguém.
  for (;;) {
    sku = String(Math.floor(Math.random() * 90000) + 10000);
    const { rowCount } = await query('SELECT 1 FROM produtos WHERE codigo_produto = $1', [sku]);
    if (!rowCount) break;
  }
  ean = eanCom(sku);
  const { rows } = await query(
    `INSERT INTO produtos (codigo_produto, descricao) VALUES ($1, 'Teste SKU curto'), ($2, 'Teste EAN como código')
     RETURNING id, codigo_produto`,
    [sku, ean],
  );
  produtos.push(...rows.map((r) => r.id));
  const doEan = rows.find((r) => r.codigo_produto === ean);
  await query(
    `INSERT INTO produtos_codigos_barras (produto_id, codigo_barras, principal) VALUES ($1, $2, TRUE)`,
    [doEan.id, ean],
  );
});

after(async () => {
  await limparMassaDeTeste({ produtos });
  await pool.end();
});

describe('casarPorEan com produto duplicado pelo EAN', () => {
  it('a linha do SKU cadastrado vai para o produto dono do EAN, com aviso', async () => {
    const { itens, ocorrencias } = await casarPorEan([
      { linha: 2, codigo_produto: sku, codigo_barras: ean, quantidade: 493 },
    ]);
    assert.equal(itens[0].codigo_produto, ean);
    assert.equal(ocorrencias.length, 1);
    assert.equal(ocorrencias[0].severidade, 'AVISO');
    assert.match(ocorrencias[0].mensagem, /dois produtos/);
  });

  it('sem código de barras na linha, nada muda', async () => {
    const { itens, ocorrencias } = await casarPorEan([{ linha: 2, codigo_produto: sku, quantidade: 1 }]);
    assert.equal(itens[0].codigo_produto, sku);
    assert.equal(ocorrencias.length, 0);
  });
});
