import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectarSeparadorDecimal, normalizarDecimal } from '../../../src/utils/numero.js';

/**
 * RN-02 — normalização numérica.
 *
 * A regra mais importante aqui é negativa: entrada inválida NUNCA vira zero.
 * Um "quantidade: 0" silencioso viraria uma falta de estoque inexistente.
 */

describe('normalizarDecimal — formato brasileiro', () => {
  it('converte milhar com ponto e decimal com vírgula', () => {
    assert.equal(normalizarDecimal('1.234,56'), '1234.56');
    assert.equal(normalizarDecimal('12.345.678,90'), '12345678.90');
    assert.equal(normalizarDecimal('0,5'), '0.5');
  });

  it('remove símbolo de moeda e espaços', () => {
    assert.equal(normalizarDecimal('R$ 1.234,56'), '1234.56');
    assert.equal(normalizarDecimal(' 45,00 '), '45.00');
    assert.equal(normalizarDecimal('R$ 99,90'), '99.90');
  });

  it('aceita número inteiro sem separador', () => {
    assert.equal(normalizarDecimal('1234'), '1234');
    assert.equal(normalizarDecimal('0'), '0');
  });
});

describe('normalizarDecimal — formato internacional', () => {
  it('converte quando o decimal é ponto', () => {
    assert.equal(normalizarDecimal('1,234.56', { decimal: '.' }), '1234.56');
    assert.equal(normalizarDecimal('1234.56', { decimal: '.' }), '1234.56');
  });
});

describe('normalizarDecimal — negativos', () => {
  it('aceita sinal de menos', () => {
    assert.equal(normalizarDecimal('-12,50'), '-12.50');
  });

  it('aceita parênteses da notação contábil', () => {
    assert.equal(normalizarDecimal('(1.234,56)'), '-1234.56');
  });

  it('não devolve "-0"', () => {
    assert.equal(normalizarDecimal('-0,00'), '0.00');
  });
});

describe('normalizarDecimal — entrada inválida devolve null, nunca zero', () => {
  const invalidos = ['', '   ', 'abc', 'N/D', '--', '1,2,3.4.5', '12a34', null, undefined];

  for (const entrada of invalidos) {
    it(`rejeita ${JSON.stringify(entrada)}`, () => {
      assert.equal(
        normalizarDecimal(entrada),
        null,
        'entrada inválida virando número seria um saldo errado silencioso',
      );
    });
  }

  it('rejeita separador decimal repetido', () => {
    assert.equal(normalizarDecimal('1,23,45'), null);
  });
});

describe('normalizarDecimal — números nativos', () => {
  it('aceita number e devolve string', () => {
    assert.equal(normalizarDecimal(1234.56), '1234.56');
    assert.equal(normalizarDecimal(0), '0');
  });

  it('rejeita NaN e Infinity', () => {
    assert.equal(normalizarDecimal(Number.NaN), null);
    assert.equal(normalizarDecimal(Number.POSITIVE_INFINITY), null);
  });
});

describe('detectarSeparadorDecimal', () => {
  it('reconhece o padrão brasileiro', () => {
    assert.equal(detectarSeparadorDecimal(['1.234,56', '99,90', '0,50']), ',');
  });

  it('reconhece o padrão internacional', () => {
    assert.equal(detectarSeparadorDecimal(['1,234.56', '99.90', '0.50']), '.');
  });

  it('sem valor inequívoco a sugestão é vazia (a tela pede a escolha)', () => {
    assert.equal(detectarSeparadorDecimal(['10', '20', '30']), '');
    assert.equal(detectarSeparadorDecimal([]), '');
  });

  it('milhar ou 3 casas ambíguo ("1.234", "12.345", "1,234") não vota', () => {
    assert.equal(detectarSeparadorDecimal(['1.234', '12.345', '999.999']), '');
    assert.equal(detectarSeparadorDecimal(['1,234', '12,345']), '');
    assert.equal(detectarSeparadorDecimal(['1.234.567', '12.345.678']), '');
    // Um valor inequívoco decide mesmo cercado de ambíguos.
    assert.equal(detectarSeparadorDecimal(['1.234', '12.345', '3,5']), ',');
    assert.equal(detectarSeparadorDecimal(['1.234', '12.345', '3.5']), '.');
  });

  it('amostra só de milhar válido + decimais inequívocos vota certo', () => {
    assert.equal(detectarSeparadorDecimal(['1.234,56', '1.234', '7,5']), ',');
    assert.equal(detectarSeparadorDecimal(['1,234.56', '1,234', '7.5']), '.');
    // Parte inteira que não é milhar válido: 3 casas são decimais.
    assert.equal(detectarSeparadorDecimal(['0.500', '0.250']), '.');
    assert.equal(detectarSeparadorDecimal(['1,2345']), ',');
  });

  it('ignora valores não textuais', () => {
    assert.equal(detectarSeparadorDecimal([10, null, '99,90']), ',');
  });
});
