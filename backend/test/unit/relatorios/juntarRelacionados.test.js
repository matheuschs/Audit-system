import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { juntarRelacionados } from '../../../src/services/relatorios/mapeamentoService.js';

/**
 * Mapeamento: o SKU curto e o produto cadastrado com o EAN desse SKU como código
 * são o mesmo item e saem num bloco só (18/11/2026).
 */

const leitura = (auditor, caixa, unidades) => ({
  usuario_id: auditor, auditor, area_id: caixa, tipo: 'CAIXA', coluna: caixa, linha: null, rack: null, unidades,
});
const item = (produtoId, sku, saldo, bipado, divergencia, leituras = []) => ({
  produto_id: produtoId, sku, descricao: 'NSPA LOC DES HID CPO AMEIXA V7 400ml',
  saldo_importado: saldo, total_bipado: bipado, divergencia, observacao: null, leituras,
});

describe('juntarRelacionados', () => {
  it('junta o SKU 88077 e o produto 7891033880775: soma saldo, bipado e divergência', () => {
    const [unico, ...resto] = juntarRelacionados([
      item('1', '88077', 493, 30, -463, [leitura('PAULO', '297', 30)]),
      item('2', '7891033880775', 0, 90, 90, [leitura('LUIZ', '244', 30), leitura('LUIZ', '245', 30), leitura('PAULO', '298', 30)]),
    ]);
    assert.equal(resto.length, 0);
    assert.equal(unico.sku, '88077 · EAN 7891033880775');
    assert.equal(unico.sku_code, '88077');
    assert.deepEqual([unico.saldo_importado, unico.total_bipado, unico.divergencia], [493, 120, -373]);
    assert.equal(unico.leituras.length, 4);
    assert.deepEqual(unico.produtos_relacionados, ['2']);
    assert.match(unico.observacao, /7891033880775/);
  });

  it('aceita o GTIN-14 (zero na frente) e o SKU pelo prefixo da loja', () => {
    const r = juntarRelacionados([
      item('1', '2038', 5, 0, -5),
      item('2', '07891033020386', 0, 5, 5),
    ], ['7891033']);
    assert.equal(r.length, 1);
    assert.equal(r[0].divergencia, 0);
  });

  it('não junta quando o SKU do EAN não está na auditoria, nem código que não é EAN', () => {
    const r = juntarRelacionados([
      item('1', '7891033581399', 0, 1, 1),
      item('2', '12345', 3, 3, 0),
      item('3', '7891033123459', 0, 2, 2), // verificador errado: não é EAN
    ]);
    assert.deepEqual(r.map((i) => i.sku), ['7891033581399', '12345', '7891033123459']);
  });
});
