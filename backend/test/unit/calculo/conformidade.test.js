import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DIRECAO,
  LIMIAR,
  TENDENCIA,
  analisarCategorias,
  analisarTendencia,
  classificarVariacao,
  compararPeriodos,
  mediaPonderada,
  pontuacao,
  separarPorDirecao,
} from '../../../src/services/calculo/conformidade.js';
import { gerarInsights } from '../../../src/services/calculo/insightsConformidade.js';

/**
 * Histórico de conformidade — o núcleo de cálculo.
 *
 * Os cenários que importam (crescimento, queda, estabilidade, série vazia,
 * um período só) não existem na base de demonstração, que tem um ano só.
 * Testá-los aqui, com função pura, é o que garante que a tela vai se
 * comportar quando o primeiro cliente tiver cinco anos de histórico.
 */

const serie = (...pares) => pares.map(([ano, p]) => ({ ano, pontuacao: p }));

describe('pontuação de conformidade (RN-23: unidades)', () => {
  const p = (corretas, base, itens) => pontuacao({ unidadesCorretas: corretas, unidadesBase: base, totalItens: itens });

  it('é Σ menor(contado, saldo) ÷ Σ maior(contado, saldo), não a fração de SKUs', () => {
    // 5 de 8 SKUs conformes (62,5% por SKU), mas 95 de 104 unidades certas.
    assert.equal(p(95, 104, 8), 91.35);
    assert.equal(p(1, 3, 3), 33.33);
  });

  it('devolve null — nunca 0 — quando não houve item auditado', () => {
    assert.equal(p(0, 0, 0), null);
    assert.equal(pontuacao({ unidadesCorretas: null, unidadesBase: null, totalItens: null }), null);
  });

  it('distingue "não auditou" de "auditou e errou tudo" e de "nada de nenhum lado"', () => {
    assert.equal(p(0, 50, 3), 0);
    // Tudo 0 contra 0: bateu (RN-23).
    assert.equal(p(0, 0, 3), 100);
  });
});

describe('média ponderada (acuracidade financeira do ano)', () => {
  it('divide a soma ponderada pelo peso', () => {
    assert.equal(mediaPonderada(8000, 100), 80);
  });

  it('sem peso não há média — devolve null, não zero', () => {
    assert.equal(mediaPonderada(8000, 0), null);
    assert.equal(mediaPonderada(null, null), null);
  });
});

describe('classificação de variação', () => {
  it('trata variação abaixo do limiar como estabilidade', () => {
    assert.equal(classificarVariacao(80, 82, 3), DIRECAO.ESTAVEL);
    assert.equal(classificarVariacao(80, 78, 3), DIRECAO.ESTAVEL);
  });

  it('acima do limiar vira melhora ou piora', () => {
    assert.equal(classificarVariacao(80, 90, 3), DIRECAO.MELHORA);
    assert.equal(classificarVariacao(80, 70, 3), DIRECAO.PIORA);
  });

  it('ausência de dado é INDETERMINADA, não estabilidade', () => {
    assert.equal(classificarVariacao(null, 80, 3), DIRECAO.INDETERMINADA);
    assert.equal(classificarVariacao(80, null, 3), DIRECAO.INDETERMINADA);
  });
});

describe('tendência', () => {
  it('crescimento consistente é EVOLUCAO', () => {
    const r = analisarTendencia(serie([2024, 68], [2025, 73], [2026, 81]));
    assert.equal(r.tendencia, TENDENCIA.EVOLUCAO);
    assert.equal(r.delta_total, 13);
    assert.ok(r.inclinacao > LIMIAR.TENDENCIA_PP_ANO);
    assert.equal(r.periodos_considerados, 3);
  });

  it('queda consistente é DETERIORACAO', () => {
    const r = analisarTendencia(serie([2024, 81], [2025, 76], [2026, 72]));
    assert.equal(r.tendencia, TENDENCIA.DETERIORACAO);
    assert.equal(r.delta_total, -9);
    assert.ok(r.inclinacao < -LIMIAR.TENDENCIA_PP_ANO);
  });

  it('oscilação pequena é ESTAVEL, não movimento', () => {
    const r = analisarTendencia(serie([2024, 80], [2025, 80.5], [2026, 81]));
    assert.equal(r.tendencia, TENDENCIA.ESTAVEL);
  });

  it('um único período não gera tendência', () => {
    const r = analisarTendencia(serie([2026, 81]));
    assert.equal(r.tendencia, TENDENCIA.INDETERMINADA);
    assert.equal(r.inclinacao, null);
    assert.equal(r.delta_total, null);
    assert.equal(r.periodos_considerados, 1);
  });

  it('série vazia não quebra e não inventa número', () => {
    const r = analisarTendencia([]);
    assert.equal(r.tendencia, TENDENCIA.INDETERMINADA);
    assert.equal(r.primeiro, null);
    assert.deepEqual(r.pontos_reta, []);
  });

  it('ano sem auditoria não entra no cálculo nem vira zero', () => {
    // 2025 vazio no meio. A tendência é de 2024 para 2026, e a reta não
    // recebe valor no ano sem dado.
    const r = analisarTendencia(serie([2024, 70], [2025, null], [2026, 80]));
    assert.equal(r.periodos_considerados, 2);
    assert.equal(r.delta_total, 10);
    assert.equal(r.pontos_reta[1], null);
    assert.ok(r.pontos_reta[0] !== null && r.pontos_reta[2] !== null);
  });
});

describe('comparação entre períodos', () => {
  it('compara anos consecutivos e mede em pontos percentuais', () => {
    const pares = compararPeriodos(serie([2024, 68], [2025, 73], [2026, 81]));
    assert.equal(pares.length, 2);
    assert.deepEqual(
      pares.map((p) => [p.de, p.para, p.delta, p.direcao]),
      [[2024, 2025, 5, DIRECAO.MELHORA], [2025, 2026, 8, DIRECAO.MELHORA]],
    );
    assert.ok(pares.every((p) => p.consecutivos));
  });

  it('pula anos vazios e sinaliza que o par não é consecutivo', () => {
    const pares = compararPeriodos(serie([2022, 70], [2023, null], [2024, null], [2025, 80]));
    assert.equal(pares.length, 1);
    assert.equal(pares[0].de, 2022);
    assert.equal(pares[0].para, 2025);
    assert.equal(pares[0].consecutivos, false);
  });

  it('um período só não produz comparação nenhuma', () => {
    assert.deepEqual(compararPeriodos(serie([2026, 81])), []);
  });
});

describe('categorias', () => {
  const anos = [2024, 2025, 2026];
  const linhas = [
    { categoria: 'ESTOQUE', ano: 2024, unidadesCorretas: 70, unidadesBase: 100, totalItens: 100 },
    { categoria: 'ESTOQUE', ano: 2026, unidadesCorretas: 87, unidadesBase: 100, totalItens: 100 },
    { categoria: 'SEGURANCA', ano: 2024, unidadesCorretas: 70, unidadesBase: 100, totalItens: 100 },
    { categoria: 'SEGURANCA', ano: 2026, unidadesCorretas: 64, unidadesBase: 100, totalItens: 100 },
    { categoria: 'DOCUMENTACAO', ano: 2024, unidadesCorretas: 82, unidadesBase: 100, totalItens: 100 },
    { categoria: 'DOCUMENTACAO', ano: 2026, unidadesCorretas: 83, unidadesBase: 100, totalItens: 100 },
    { categoria: 'NOVA', ano: 2026, unidadesCorretas: 90, unidadesBase: 100, totalItens: 100 },
  ];

  it('classifica melhora, piora e estabilidade por categoria', () => {
    const r = analisarCategorias(linhas, anos);
    const porNome = Object.fromEntries(r.map((c) => [c.categoria, c]));

    assert.equal(porNome.ESTOQUE.direcao, DIRECAO.MELHORA);
    assert.equal(porNome.ESTOQUE.delta, 17);
    assert.equal(porNome.SEGURANCA.direcao, DIRECAO.PIORA);
    assert.equal(porNome.SEGURANCA.delta, -6);
    assert.equal(porNome.DOCUMENTACAO.direcao, DIRECAO.ESTAVEL);
  });

  it('categoria com um período só fica sem comparação, não estável', () => {
    const r = analisarCategorias(linhas, anos);
    const nova = r.find((c) => c.categoria === 'NOVA');
    assert.equal(nova.direcao, DIRECAO.INDETERMINADA);
    assert.equal(nova.delta, null);
    assert.equal(nova.periodos_com_dado, 1);
  });

  it('preenche o ano sem dado com buraco, não com zero', () => {
    const r = analisarCategorias(linhas, anos);
    const estoque = r.find((c) => c.categoria === 'ESTOQUE');
    assert.deepEqual(estoque.historico.map((h) => h.pontuacao), [70, null, 87]);
  });

  it('ordena a pior conformidade atual primeiro — é onde se age', () => {
    const r = analisarCategorias(linhas, anos);
    assert.equal(r[0].categoria, 'SEGURANCA');
  });

  it('separa por direção, com a maior variação de cada lado à frente', () => {
    const d = separarPorDirecao(analisarCategorias(linhas, anos));
    assert.deepEqual(d.melhorias.map((c) => c.categoria), ['ESTOQUE']);
    assert.deepEqual(d.deterioracoes.map((c) => c.categoria), ['SEGURANCA']);
    assert.deepEqual(d.estaveis.map((c) => c.categoria), ['DOCUMENTACAO']);
    assert.deepEqual(d.sem_comparacao.map((c) => c.categoria), ['NOVA']);
  });

  it('sem categoria nenhuma devolve lista vazia, sem quebrar', () => {
    assert.deepEqual(analisarCategorias([], anos), []);
  });
});

describe('insights', () => {
  function montar(pontos, linhasCategoria = [], anos = []) {
    const s = serie(...pontos);
    const analise = analisarTendencia(s);
    const categorias = analisarCategorias(linhasCategoria, anos);
    return gerarInsights({
      serie: s,
      analise,
      categorias,
      direcoes: separarPorDirecao(categorias),
      coberturaCategorias: null,
    });
  }

  it('aponta evolução consistente quando a loja sobe', () => {
    const codigos = montar([[2024, 68], [2025, 75], [2026, 84]]).map((i) => i.codigo);
    assert.ok(codigos.includes('LOJA_EM_EVOLUCAO'));
  });

  it('aponta deterioração quando a loja cai', () => {
    const codigos = montar([[2024, 84], [2025, 76], [2026, 68]]).map((i) => i.codigo);
    assert.ok(codigos.includes('LOJA_EM_DETERIORACAO'));
  });

  it('não opina sobre tendência com um período só, e diz por quê', () => {
    const insights = montar([[2026, 81]]);
    const codigos = insights.map((i) => i.codigo);
    assert.ok(codigos.includes('HISTORICO_INSUFICIENTE'));
    assert.ok(!codigos.includes('LOJA_EM_EVOLUCAO'));
    assert.ok(!codigos.includes('LOJA_EM_DETERIORACAO'));
  });

  it('detecta queda de categoria em períodos consecutivos', () => {
    const anos = [2024, 2025, 2026];
    const linhas = [
      { categoria: 'SEGURANCA', ano: 2024, unidadesCorretas: 90, unidadesBase: 100, totalItens: 100 },
      { categoria: 'SEGURANCA', ano: 2025, unidadesCorretas: 80, unidadesBase: 100, totalItens: 100 },
      { categoria: 'SEGURANCA', ano: 2026, unidadesCorretas: 68, unidadesBase: 100, totalItens: 100 },
    ];
    const insight = montar([[2024, 90], [2025, 80], [2026, 68]], linhas, anos)
      .find((i) => i.codigo === 'CATEGORIA_QUEDA_PERSISTENTE');
    assert.ok(insight, 'deveria detectar a queda persistente');
    assert.equal(insight.dados.periodos, 2);
    assert.equal(insight.dados.categoria, 'SEGURANCA');
  });

  it('avisa quando a cobertura de categoria é baixa demais para representar a loja', () => {
    const insights = gerarInsights({
      serie: serie([2024, 70], [2026, 80]),
      analise: analisarTendencia(serie([2024, 70], [2026, 80])),
      categorias: [],
      direcoes: separarPorDirecao([]),
      coberturaCategorias: 0.02,
    });
    assert.ok(insights.some((i) => i.codigo === 'COBERTURA_CATEGORIA_BAIXA'));
  });

  it('sinaliza acuracidade anômala da RN-24', () => {
    const insights = gerarInsights({
      serie: serie([2024, 70], [2026, 80]),
      analise: analisarTendencia(serie([2024, 70], [2026, 80])),
      categorias: [],
      direcoes: separarPorDirecao([]),
      coberturaCategorias: 1,
      temAnomalia: true,
    });
    assert.ok(insights.some((i) => i.codigo === 'ACURACIDADE_ANOMALA'));
  });

  it('todo insight carrega os dados que sustentam a frase', () => {
    for (const i of montar([[2024, 68], [2025, 75], [2026, 84]])) {
      assert.equal(typeof i.codigo, 'string');
      assert.equal(typeof i.texto, 'string');
      assert.ok(i.texto.length > 0);
      assert.equal(typeof i.dados, 'object');
    }
  });
});
