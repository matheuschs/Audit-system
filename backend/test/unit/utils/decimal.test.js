import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  absoluto, arredondar, comparar, decompor, dentroDaFaixa, dividir, ehZero,
  igual, maior, menor, multiplicar, negar, sinal, somar, somarLista, subtrair,
} from '../../../src/utils/decimal.js';

/**
 * Aritmética decimal exata.
 *
 * Estes testes existem porque a Fase 4 decide o destino de uma divergência
 * comparando quantidades. Um erro de 1 na décima casa não aparece como falha:
 * aparece como uma divergência confirmada que deveria ter ido para a terceira
 * contagem — ou o contrário.
 */

describe('decompor', () => {
  it('separa sinal, dígitos e escala', () => {
    assert.deepEqual(decompor('-12.3400'), { negativo: true, digitos: 123400n, escala: 4 });
    assert.deepEqual(decompor('7'), { negativo: false, digitos: 7n, escala: 0 });
  });

  it('aceita notação sem parte inteira ou sem decimais', () => {
    assert.deepEqual(decompor('.5'), { negativo: false, digitos: 5n, escala: 1 });
    assert.deepEqual(decompor('5.'), { negativo: false, digitos: 5n, escala: 0 });
  });

  it('trata nulo e vazio como zero', () => {
    for (const entrada of [null, undefined, '']) {
      assert.equal(decompor(entrada).digitos, 0n);
    }
  });

  it('não existe zero negativo', () => {
    assert.equal(decompor('-0').negativo, false);
    assert.equal(decompor('-0.000').negativo, false);
  });

  it('recusa entrada que não é decimal, em vez de assumir zero', () => {
    for (const lixo of ['abc', '1,5', '1.2.3', '--3', 'NaN']) {
      assert.throws(() => decompor(lixo), TypeError, `deveria recusar ${lixo}`);
    }
  });
});

describe('comparação — o que a RN-18 pergunta', () => {
  it('mesma quantidade escrita de formas diferentes é igual', () => {
    assert.ok(igual('12', '12.0000'));
    assert.ok(igual('0', '-0'));
    assert.ok(igual('.5', '0.50'));
  });

  it('distingue valores que o double confundiria', () => {
    // 16 dígitos significativos: Number() colapsaria os dois no mesmo valor.
    const a = '1234567890.1234567';
    const b = '1234567890.1234568';
    assert.equal(Number(a), Number(b), 'premissa: o double realmente confunde');
    assert.ok(!igual(a, b), 'a comparação exata precisa separá-los');
    assert.equal(comparar(a, b), -1);
  });

  it('ordena com sinal', () => {
    assert.equal(comparar('-5', '3'), -1);
    assert.equal(comparar('3', '-5'), 1);
    assert.ok(menor('-10', '-9'));
    assert.ok(maior('0.0001', '0'));
  });

  it('sinal e zero', () => {
    assert.equal(sinal('-0.0001'), -1);
    assert.equal(sinal('0.0000'), 0);
    assert.equal(sinal('3'), 1);
    assert.ok(ehZero('0.0000'));
    assert.ok(!ehZero('0.0001'));
  });
});

describe('aritmética exata', () => {
  it('soma sem erro de ponto flutuante', () => {
    // O caso clássico: 0.1 + 0.2 em double dá 0.30000000000000004.
    assert.equal(somar('0.1', '0.2'), '0.3');
    assert.equal(somar('1.005', '2.005'), '3.010');
  });

  it('subtrai preservando a maior escala', () => {
    assert.equal(subtrair('10', '2.5000'), '7.5000');
    assert.equal(subtrair('2.5', '10'), '-7.5');
  });

  it('multiplica somando as escalas', () => {
    assert.equal(multiplicar('1.5', '2.50'), '3.750');
    assert.equal(multiplicar('-3', '4'), '-12');
    assert.equal(multiplicar('0', '99.99'), '0.00');
  });

  it('absoluto e negação', () => {
    assert.equal(absoluto('-12.34'), '12.34');
    assert.equal(absoluto('12.34'), '12.34');
    assert.equal(negar('12.34'), '-12.34');
    assert.equal(negar('-12.34'), '12.34');
  });

  it('soma listas longas sem desviar', () => {
    const centavos = Array.from({ length: 1000 }, () => '0.01');
    assert.equal(somarLista(centavos), '10.00');
  });
});

describe('divisão — a única operação que perde informação', () => {
  it('exige o número de casas', () => {
    assert.throws(() => dividir('1', '3'), TypeError);
    assert.throws(() => dividir('1', '3', -1), TypeError);
  });

  it('arredonda meio para cima em valor absoluto', () => {
    assert.equal(dividir('1', '3', 4), '0.3333');
    assert.equal(dividir('2', '3', 4), '0.6667');
    assert.equal(dividir('-2', '3', 4), '-0.6667');
  });

  it('divisão por zero devolve null, e não erro', () => {
    // Acuracidade de uma auditoria sem valor teórico: ausência de base,
    // não falha do sistema.
    assert.equal(dividir('10', '0', 2), null);
    assert.equal(dividir('10', '0.0000', 2), null);
  });

  it('arredondar usa a mesma regra', () => {
    assert.equal(arredondar('12.345', 2), '12.35');
    assert.equal(arredondar('12.344', 2), '12.34');
    assert.equal(arredondar('-12.345', 2), '-12.35');
    assert.equal(arredondar('7', 2), '7.00');
  });
});

describe('dentroDaFaixa — semiaberta, como o NUMRANGE das criticidades', () => {
  it('inclui o mínimo e exclui o máximo', () => {
    assert.equal(dentroDaFaixa('50', '50', '250'), true);
    assert.equal(dentroDaFaixa('249.99', '50', '250'), true);
    assert.equal(dentroDaFaixa('250', '50', '250'), false, 'a fronteira pertence à faixa seguinte');
    assert.equal(dentroDaFaixa('49.99', '50', '250'), false);
  });

  it('máximo nulo significa sem teto', () => {
    assert.equal(dentroDaFaixa('999999', '1000', null), true);
    assert.equal(dentroDaFaixa('999', '1000', null), false);
  });

  it('mínimo nulo significa sem piso', () => {
    assert.equal(dentroDaFaixa('0', null, '50'), true);
  });
});
