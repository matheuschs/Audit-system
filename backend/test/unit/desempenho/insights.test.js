import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { compararResumos, gerarInsights } from '../../../src/services/desempenho/insights.js';

/**
 * `compararResumos`/`gerarInsights` nunca tinham teste unitário isolado —
 * só eram exercitados via `montarResumo` nos testes de integração. Cobertos
 * aqui junto da Fase 9 (complexidade) porque é exatamente o comportamento
 * novo que se soma aos já existentes: a leitura de "variou X% de tempo" não
 * deveria ficar sozinha quando a complexidade média também mudou.
 */

function resumo(sobrepor = {}) {
  return {
    tempo: { medio_ativo_seg: 3000, sessoes_desatualizadas: 0 },
    produtividade: { itens_por_hora: 30 },
    nao_conformidades: { acuracidade_sku_media: 0.9 },
    complexidade: { nivel_medio: null, produtividade_por_nivel: [] },
    ...sobrepor,
  };
}

function qualidade(sobrepor = {}) {
  return {
    qualidade: 80,
    evidencias: { avaliadas: 0, taxa_aprovacao: null },
    revisoes: { auditorias_avaliadas: 0, com_revisao: 0 },
    ...sobrepor,
  };
}

describe('compararResumos', () => {
  it('complexidade_mudou é null quando falta nível médio em algum dos dois períodos', () => {
    const cmp = compararResumos(
      resumo({ complexidade: { nivel_medio: 'ALTA', produtividade_por_nivel: [] } }),
      resumo({ complexidade: { nivel_medio: null, produtividade_por_nivel: [] } }),
      qualidade(), qualidade(),
    );
    assert.equal(cmp.complexidade_mudou, null);
  });

  it('complexidade_mudou é true quando o nível médio dos dois períodos difere', () => {
    const cmp = compararResumos(
      resumo({ complexidade: { nivel_medio: 'ALTA', produtividade_por_nivel: [] } }),
      resumo({ complexidade: { nivel_medio: 'BAIXA', produtividade_por_nivel: [] } }),
      qualidade(), qualidade(),
    );
    assert.equal(cmp.complexidade_mudou, true);
  });

  it('complexidade_mudou é false quando o nível médio é o mesmo', () => {
    const cmp = compararResumos(
      resumo({ complexidade: { nivel_medio: 'MEDIA', produtividade_por_nivel: [] } }),
      resumo({ complexidade: { nivel_medio: 'MEDIA', produtividade_por_nivel: [] } }),
      qualidade(), qualidade(),
    );
    assert.equal(cmp.complexidade_mudou, false);
  });
});

describe('gerarInsights', () => {
  it('nota a mudança de complexidade só junto do insight de variação de tempo, nunca sozinha', () => {
    const atual = resumo({ tempo: { medio_ativo_seg: 4000, sessoes_desatualizadas: 0 } });
    const anterior = resumo({ tempo: { medio_ativo_seg: 3000, sessoes_desatualizadas: 0 } });
    const cmp = compararResumos(
      { ...atual, complexidade: { nivel_medio: 'ALTA', produtividade_por_nivel: [] } },
      { ...anterior, complexidade: { nivel_medio: 'BAIXA', produtividade_por_nivel: [] } },
      qualidade(), qualidade(),
    );
    const insights = gerarInsights(
      { ...atual, complexidade: { nivel_medio: 'ALTA', produtividade_por_nivel: [] } },
      cmp, [], qualidade(),
    );
    assert.ok(insights.some((i) => i.texto.includes('tempo ativo médio')));
    assert.ok(insights.some((i) => i.texto.includes('complexidade média')));
  });

  it('sem mudança de tempo, não comenta complexidade mesmo que o nível tenha mudado', () => {
    const cmp = { tempo_medio_ativo: null, itens_por_hora: null, acuracidade_sku: null, qualidade: null, complexidade_mudou: true };
    const insights = gerarInsights(resumo(), cmp, [], qualidade());
    assert.ok(!insights.some((i) => i.texto.includes('complexidade média')));
  });

  it('descreve produtividade por nível quando há dois ou mais níveis com dado', () => {
    const atual = resumo({
      complexidade: {
        nivel_medio: 'MEDIA',
        produtividade_por_nivel: [
          { nivel: 'BAIXA', auditorias: 2, itens_por_hora: 60 },
          { nivel: 'ALTA', auditorias: 1, itens_por_hora: 20 },
        ],
      },
    });
    const cmp = { tempo_medio_ativo: null, itens_por_hora: null, acuracidade_sku: null, qualidade: null, complexidade_mudou: null };
    const insights = gerarInsights(atual, cmp, [], qualidade());
    const insight = insights.find((i) => i.texto.includes('varia conforme a complexidade'));
    assert.ok(insight, JSON.stringify(insights));
    assert.match(insight.texto, /baixa: 60,0 itens\/hora/);
    assert.match(insight.texto, /alta: 20,0 itens\/hora/);
  });

  it('um único nível com dado não gera o insight de variação por complexidade', () => {
    const atual = resumo({
      complexidade: {
        nivel_medio: 'BAIXA',
        produtividade_por_nivel: [{ nivel: 'BAIXA', auditorias: 2, itens_por_hora: 60 }],
      },
    });
    const cmp = { tempo_medio_ativo: null, itens_por_hora: null, acuracidade_sku: null, qualidade: null, complexidade_mudou: null };
    const insights = gerarInsights(atual, cmp, [], qualidade());
    assert.ok(!insights.some((i) => i.texto.includes('varia conforme a complexidade')));
  });
});
