import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { NumeroDaPlanilha, formatoNumericoAmbiguo, normalizarDecimal } from '../../src/utils/numero.js';

/**
 * L5-04: com o separador decimal escolhido, "12.5" virava 125, "1.23" virava 123 e
 * "1,234.56" virava 1.2346, sem aviso nenhum. Agora cada valor é lido conforme o separador;
 * o que o contradiz não é convertido (null + `formatoNumericoAmbiguo`).
 */
describe('normalizarDecimal: o separador escolhido manda e o que o contradiz não é adivinhado', () => {
  const VIRGULA = { decimal: ',' };
  const PONTO = { decimal: '.' };

  it('modo vírgula: formatos coerentes são convertidos', () => {
    const casos = {
      '12,5': '12.5', '1.234,56': '1234.56', '1.234': '1234', '12.345.678,9': '12345678.9',
      '1234,5': '1234.5', '0,5': '0.5', ',5': '0.5', '12': '12', 'R$ 1.234,56': '1234.56',
      '(1.234,56)': '-1234.56', '-3,00': '-3.00',
    };
    for (const [entrada, esperado] of Object.entries(casos)) {
      assert.equal(normalizarDecimal(entrada, VIRGULA), esperado, entrada);
    }
  });

  it('modo vírgula: valor que seria lido ×10/×100 não é convertido e é ambíguo', () => {
    for (const entrada of ['12.5', '1.23', '1.2.3', '1,234.56', '0.500', '1234.5', '1.2345', '1,2,3', '1.234,5.6']) {
      assert.equal(normalizarDecimal(entrada, VIRGULA), null, entrada);
      assert.equal(formatoNumericoAmbiguo(entrada, VIRGULA), true, entrada);
    }
  });

  it('modo ponto: simétrico', () => {
    const casos = { '12.5': '12.5', '1,234.56': '1234.56', '1,234': '1234', '1234.5': '1234.5', 'R$ 3.00': '3.00' };
    for (const [entrada, esperado] of Object.entries(casos)) {
      assert.equal(normalizarDecimal(entrada, PONTO), esperado, entrada);
    }
    for (const entrada of ['12,5', 'R$ 3,00', '1,23', '1.234,56', '1,2,3']) {
      assert.equal(normalizarDecimal(entrada, PONTO), null, entrada);
      assert.equal(formatoNumericoAmbiguo(entrada, PONTO), true, entrada);
    }
  });

  it('o que não é número continua inválido, não ambíguo', () => {
    for (const entrada of ['abc', '1e3', '0x10', 'Infinity', '']) {
      assert.equal(normalizarDecimal(entrada, VIRGULA), null, entrada);
      assert.equal(formatoNumericoAmbiguo(entrada, VIRGULA), false, entrada);
    }
  });

  it('célula numérica nativa do XLSX e number continuam intocados em qualquer modo', () => {
    for (const opcoes of [VIRGULA, PONTO]) {
      assert.equal(normalizarDecimal(new NumeroDaPlanilha(12.5), opcoes), '12.5');
      assert.equal(normalizarDecimal(12.5, opcoes), '12.5');
      assert.equal(formatoNumericoAmbiguo(new NumeroDaPlanilha(12.5), opcoes), false);
    }
  });
});
