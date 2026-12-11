import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  linhasDeLancamento, montarCsv, skuParaErp,
} from '../../../src/services/relatorios/lancamentoService.js';

describe('Planilha de lançamento (ERP externo)', () => {
  it('uma linha por SKU bipada, em ordem numérica, sem as que ninguém bipou', () => {
    const itens = [
      { sku: '90822', quantidade_final: 1449 },
      { sku: '1302', quantidade_final: 9 },
      { sku: '4443', quantidade_final: 0 },
      { sku: '47145', quantidade_final: 8 },
    ];
    assert.deepEqual(linhasDeLancamento(itens), [
      { sku: '1302', quantidade: 9 },
      { sku: '47145', quantidade: 8 },
      { sku: '90822', quantidade: 1449 },
    ]);
  });

  it('formato idêntico ao da planilha de referência: loja;SKU;quantidade, sem cabeçalho', () => {
    const csv = montarCsv('12464', [{ sku: '1302', quantidade: 9 }, { sku: '1314', quantidade: 6 }]);
    assert.equal(csv, '12464;1302;9\r\n12464;1314;6\r\n');
  });

  it('produto cadastrado com o EAN como código vira a SKU e soma com a SKU do mesmo item', () => {
    // 7891033880775 → referência 88077 (dígitos 8–12)
    assert.equal(skuParaErp('7891033880775'), '88077');
    const itens = [
      { sku: '88077', quantidade_final: 10 },
      { sku: '7891033880775', quantidade_final: 4 },
    ];
    assert.deepEqual(linhasDeLancamento(itens), [{ sku: '88077', quantidade: 14 }]);
  });

  it('item já unido pelo mapeamento usa o sku_code, não o rótulo "SKU · EAN"', () => {
    const itens = [{ sku: '88077 · EAN 7891033880775', sku_code: '88077', quantidade_final: 14 }];
    assert.deepEqual(linhasDeLancamento(itens), [{ sku: '88077', quantidade: 14 }]);
  });

  it('usa a quantidade final (após recontagem), não o bipado; sem linhas o arquivo é vazio', () => {
    const itens = [{ sku: '5', total_bipado: 3, quantidade_final: 7 }, { sku: '6', total_bipado: 2, quantidade_final: 0 }];
    assert.deepEqual(linhasDeLancamento(itens), [{ sku: '5', quantidade: 7 }]);
    assert.equal(montarCsv('1', []), '');
  });
});
