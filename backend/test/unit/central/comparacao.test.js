import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { comparar } from '../../../src/services/central/comparacao.js';

/**
 * A regra que este arquivo protege: **subir nem sempre é melhorar**.
 *
 * É o erro que a seção 8 do pedido manda não cometer — seta verde para cima
 * em "auditorias atrasadas". Sem estes testes, uma refatoração que trocasse o
 * sinal passaria despercebida, porque o número exibido continuaria certo.
 */

describe('comparação com o período anterior', () => {
  it('conformidade subindo é melhora', () => {
    const r = comparar(82, 78);
    assert.equal(r.direcao, 'melhora');
    assert.equal(r.variacao, 4);
    assert.ok(Math.abs(r.variacao_percentual - 5.128) < 0.01);
  });

  it('conformidade caindo é piora', () => {
    assert.equal(comparar(74, 91).direcao, 'piora');
  });

  it('atraso caindo é MELHORA, não piora', () => {
    const r = comparar(4, 7, { sentido: 'menor_melhor' });
    assert.equal(r.direcao, 'melhora');
    assert.equal(r.variacao, -3);
  });

  it('atraso subindo é PIORA, mesmo o número tendo crescido', () => {
    assert.equal(comparar(9, 7, { sentido: 'menor_melhor' }).direcao, 'piora');
  });

  it('variação irrelevante é estável, não uma seta enganosa', () => {
    assert.equal(comparar(100.2, 100).direcao, 'estavel');
  });

  it('sem período anterior não inventa tendência', () => {
    const r = comparar(42, null);
    assert.equal(r.atual, 42);
    assert.equal(r.anterior, null);
    assert.equal(r.direcao, null);
    assert.equal(r.variacao, null, '"0%" sugeriria estabilidade onde não há com o que comparar');
  });

  it('sem valor atual devolve tudo nulo em vez de quebrar', () => {
    const r = comparar(null, 10);
    assert.equal(r.atual, null);
    assert.equal(r.direcao, null);
  });

  it('anterior zero não vira divisão por zero', () => {
    const r = comparar(5, 0, { sentido: 'menor_melhor' });
    assert.equal(r.variacao, 5);
    assert.equal(r.variacao_percentual, null);
    assert.equal(r.direcao, 'piora');
  });

  it('aceita string (NUMERIC do driver pg chega assim)', () => {
    const r = comparar('98.5000', '97.0000');
    assert.equal(r.atual, 98.5);
    assert.equal(r.direcao, 'melhora');
  });
});