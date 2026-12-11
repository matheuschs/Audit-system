import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { movimentacaoSchema } from '../../src/validators/resultado.schema.js';
import { justificativaSchema } from '../../src/validators/tratativa.schema.js';
import { paraDecimalSimples } from '../../src/utils/decimal.js';
import { normalizarDecimal } from '../../src/utils/numero.js';
import {
  LIMITE, excedeQuantidade, excedePrecoUnitario, excedeValorTotal, totaisDoSaldoQueExcedem,
} from '../../src/utils/limitesNumericos.js';

describe('limites numéricos das colunas', () => {
  it('derivam da precisão e da escala do banco', () => {
    assert.equal(LIMITE.QUANTIDADE, '99999999999999.9999'); // NUMERIC(18,4)
    assert.equal(LIMITE.PRECO_UNITARIO, '999999999999.999999'); // NUMERIC(18,6)
    assert.equal(LIMITE.VALOR_TOTAL, '9999999999999999.99'); // NUMERIC(18,2)
  });

  it('o limite cabe; o seguinte não', () => {
    assert.equal(excedeQuantidade('99999999999999.9999'), false);
    assert.equal(excedeQuantidade('99999999999999.99995'), true, 'arredonda para 1e14');
    assert.equal(excedeQuantidade('100000000000000'), true);
    assert.equal(excedeQuantidade('1e30'), true);
    assert.equal(excedeQuantidade('1e-7'), false);
    assert.equal(excedePrecoUnitario('999999999999.999999'), false);
    assert.equal(excedePrecoUnitario('1000000000000'), true);
    assert.equal(excedeValorTotal('10000000000000', '100000000000'), true);
    assert.equal(excedeValorTotal('10', '2.5'), false);
  });

  it('movimentação e justificativa recusam quantidade que estoura a coluna', () => {
    const base = { produto_id: 1, tipo: 'ENTRADA', ocorrido_em: '2026-12-01T10:00:00-03:00' };
    assert.equal(movimentacaoSchema.safeParse({ ...base, quantidade: '99999999999999999999' }).success, false);
    assert.equal(movimentacaoSchema.safeParse({ ...base, quantidade: '12.5' }).success, true);
    assert.equal(justificativaSchema.safeParse({ motivo_id: 1, quantidade_justificada: '99999999999999999999' }).success, false);
    assert.equal(justificativaSchema.safeParse({ motivo_id: 1, quantidade_justificada: '3' }).success, true);
  });

  it('notação científica é aceita pelas duas comparações, sem lançar', () => {
    // Regressão: '1e-7' (String(1e-7) de célula numérica do XLSX) fazia
    // excedeValorTotal lançar TypeError e o /validar voltava a dar 500.
    for (const pequeno of ['1e-7', '1.5e-7', '-1e-7']) {
      assert.equal(excedeQuantidade(pequeno), false, pequeno);
      assert.equal(excedePrecoUnitario(pequeno), false, pequeno);
      assert.equal(excedeValorTotal(pequeno, '2'), false, `${pequeno} × 2`);
      assert.equal(excedeValorTotal('2', pequeno), false, `2 × ${pequeno}`);
    }
    for (const grande of ['1e30', '1E+21', '-1e30']) {
      assert.equal(excedeQuantidade(grande), true, grande);
      assert.equal(excedePrecoUnitario(grande), true, grande);
      assert.equal(excedeValorTotal(grande, '2'), true, `${grande} × 2`);
    }
    assert.equal(excedeValorTotal('1e10', '1e7'), true, '1e17 > 1e16');
    assert.equal(excedeValorTotal('1e3', '1e-7'), false);
    assert.equal(excedeValorTotal('abc', '2'), true, 'o que não é número não cabe');
    assert.equal(excedeQuantidade('1e999999'), true, 'expoente absurdo não gera texto gigante');
  });

  it('notação científica vira decimal simples, e o parser nunca a devolve', () => {
    assert.equal(paraDecimalSimples('1e-7'), '0.0000001');
    assert.equal(paraDecimalSimples('1.5e-7'), '0.00000015');
    assert.equal(paraDecimalSimples('-1e-7'), '-0.0000001');
    assert.equal(paraDecimalSimples('1E+21'), '1000000000000000000000');
    assert.equal(paraDecimalSimples('12.34e2'), '1234');
    assert.equal(paraDecimalSimples('12.50'), '12.50');
    assert.equal(normalizarDecimal(1e-7), '0.0000001');
    assert.equal(normalizarDecimal(1e21), '1000000000000000000000');
    assert.equal(normalizarDecimal(12.5), '12.5');
  });
});

describe('totaisDoSaldoQueExcedem: a soma do saldo, não só cada linha', () => {
  const linha = (quantidade, custo = '0', preco = '0') => ({
    quantidade, custo_unitario: custo, preco_venda: preco,
  });

  it('duas linhas no teto de quantidade estouram total_quantidade', () => {
    assert.deepEqual(
      totaisDoSaldoQueExcedem([linha(LIMITE.QUANTIDADE), linha('1')]),
      ['quantidade'],
    );
  });

  it('cada valor cabe e a soma de custo e de venda não', () => {
    const grande = linha('1000000', '9999999999', '9999999999');
    assert.deepEqual(totaisDoSaldoQueExcedem([grande, grande]), ['valor_custo', 'valor_venda']);
  });

  it('exatamente no teto passa, e saldo comum passa', () => {
    assert.deepEqual(totaisDoSaldoQueExcedem([linha(LIMITE.QUANTIDADE)]), []);
    assert.deepEqual(totaisDoSaldoQueExcedem([linha('10', '2.5', '5'), linha('3', '1.25', '2')]), []);
  });
});
