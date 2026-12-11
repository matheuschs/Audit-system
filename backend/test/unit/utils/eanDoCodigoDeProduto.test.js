import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { eanDoCodigoDeProduto } from '../../../src/utils/codigoBarras.js';
import validacao from '../../../src/services/importacao/validacaoService.js';

describe('eanDoCodigoDeProduto', () => {
  it('tira o zero do GTIN-14 de quem é EAN-13 com dígito correto', () => {
    assert.equal(eanDoCodigoDeProduto('07891033053858'), '7891033053858');
    assert.equal(eanDoCodigoDeProduto('7891033053858'), '7891033053858');
  });

  it('não mexe no que não é EAN-13', () => {
    for (const codigo of ['6635', '99900145', '07891033053859', '17891033053855', '00000000000000', '', null]) {
      assert.equal(eanDoCodigoDeProduto(codigo), null, String(codigo));
    }
  });
});

describe('Importação de saldo: EAN na coluna do código', () => {
  it('a linha fica com o SKU code de dentro do EAN e o código de barras de 13 dígitos', () => {
    const { item } = validacao.validarLinha({
      campos: ['07891033053858', 'Produto', '3'],
      cabecalho: ['Codigo', 'Descricao', 'Estoque'],
      mapa: { Codigo: 'codigo_produto', Descricao: 'descricao', Estoque: 'quantidade' },
      numero: 2,
      separadorDecimal: ',',
    });
    // 7891033 | 05385 | 8 → SKU code 5385 (sem zeros à esquerda)
    assert.equal(item.codigo_produto, '5385');
    assert.equal(item.codigo_barras, '7891033053858');
  });
});
