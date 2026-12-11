import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { classificarComplexidade } from '../../../src/services/calculo/complexidade.js';

/**
 * `classificarComplexidade` é a parte pura da Fase 9 (complexidade da
 * auditoria) — recebe o total de SKUs da auditoria e a mediana histórica DA
 * MESMA LOJA já calculada (`medianaSkusPorLoja`), nunca consulta o banco.
 */

function medianas(mapa) {
  return new Map(Object.entries(mapa).map(([lojaId, valor]) => [Number(lojaId), valor]));
}

describe('classificarComplexidade', () => {
  it('sem total de SKUs não classifica', () => {
    assert.equal(classificarComplexidade({ totalSkus: null, areas: 1, lojaId: 1 }, medianas({})), null);
    assert.equal(classificarComplexidade({ totalSkus: 0, areas: 1, lojaId: 1 }, medianas({})), null);
  });

  it('sem mediana da loja (nenhum histórico ainda) não classifica', () => {
    const r = classificarComplexidade({ totalSkus: 200, areas: 1, lojaId: 1 }, medianas({}));
    assert.equal(r, null);
  });

  it('com menos de 3 amostras históricas na loja, não classifica (não inventa régua)', () => {
    const m = medianas({ 1: { amostras: 2, mediana: 100 } });
    assert.equal(classificarComplexidade({ totalSkus: 100, areas: 1, lojaId: 1 }, m), null);
  });

  it('total de SKUs próximo da mediana da loja é MEDIA', () => {
    const m = medianas({ 1: { amostras: 5, mediana: 100 } });
    const r = classificarComplexidade({ totalSkus: 110, areas: 1, lojaId: 1 }, m);
    assert.equal(r.nivel, 'MEDIA');
  });

  it('total de SKUs bem abaixo da mediana da loja é BAIXA', () => {
    const m = medianas({ 1: { amostras: 5, mediana: 100 } });
    const r = classificarComplexidade({ totalSkus: 50, areas: 1, lojaId: 1 }, m);
    assert.equal(r.nivel, 'BAIXA');
  });

  it('total de SKUs bem acima da mediana da loja é ALTA', () => {
    const m = medianas({ 1: { amostras: 5, mediana: 100 } });
    const r = classificarComplexidade({ totalSkus: 500, areas: 1, lojaId: 1 }, m);
    assert.equal(r.nivel, 'ALTA');
  });

  it('mais de uma área empurra o nível um degrau acima', () => {
    const m = medianas({ 1: { amostras: 5, mediana: 100 } });
    const baixaComArea = classificarComplexidade({ totalSkus: 50, areas: 3, lojaId: 1 }, m);
    assert.equal(baixaComArea.nivel, 'MEDIA');
  });

  it('ALTA com várias áreas continua ALTA — não estoura o topo da escala', () => {
    const m = medianas({ 1: { amostras: 5, mediana: 100 } });
    const r = classificarComplexidade({ totalSkus: 500, areas: 4, lojaId: 1 }, m);
    assert.equal(r.nivel, 'ALTA');
  });

  it('cada loja compara com a própria mediana, não a de outra loja', () => {
    const m = medianas({
      1: { amostras: 5, mediana: 100 }, // loja pequena
      2: { amostras: 5, mediana: 1000 }, // loja grande
    });
    // Mesmo total de SKUs, leituras opostas conforme a loja.
    const naLoja1 = classificarComplexidade({ totalSkus: 500, areas: 1, lojaId: 1 }, m);
    const naLoja2 = classificarComplexidade({ totalSkus: 500, areas: 1, lojaId: 2 }, m);
    assert.equal(naLoja1.nivel, 'ALTA');
    assert.equal(naLoja2.nivel, 'BAIXA');
  });
});
