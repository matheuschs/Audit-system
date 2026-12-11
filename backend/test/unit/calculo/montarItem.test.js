import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { montarItem } from '../../../src/services/calculo/resultadoService.js';
import { CLASSIFICACAO } from '../../../src/services/calculo/classificador.js';
import { CONSENSO } from '../../../src/services/calculo/consenso.js';

/**
 * RN-15 (estoque teórico ajustado) e RN-21 (valores financeiros), na função
 * que junta todas as decisões da apuração de um produto.
 */

const FAIXAS = [
  { codigo: 'BAIXA', nome: 'Baixa', cor_hex: '#0F7452', ordem: 1, valor_min: '0', valor_max: '50' },
  { codigo: 'MEDIA', nome: 'Média', cor_hex: '#8F6209', ordem: 2, valor_min: '50', valor_max: '250', exige_justificativa: true },
  { codigo: 'CRITICA', nome: 'Crítica', cor_hex: '#7B1A1A', ordem: 3, valor_min: '250', valor_max: null, exige_justificativa: true, exige_evidencia: true, exige_terceira_contagem: true },
];

const contexto = (extras = {}) => ({
  considerarMovimentacoes: true,
  toleranciaQuantidade: '0',
  toleranciaPercentual: '0',
  baseCriticidade: 'CUSTO',
  maximoContagens: 3,
  faixas: FAIXAS,
  rodada: 1,
  ...extras,
});

const linha = (extras = {}) => ({
  produto_id: '42',
  quantidade_snapshot: '100',
  quantidade_entradas: '0',
  quantidade_saidas: '0',
  custo_snapshot: '10.000000',
  preco_snapshot: '25.000000',
  custo_ultimo_conhecido: null,
  preco_ultimo_conhecido: null,
  c1: null, c2: null, c3: null, extras: null,
  marcado_critico: false,
  ...extras,
});

describe('RN-15 — estoque teórico ajustado', () => {
  it('soma entradas e subtrai saídas do snapshot', () => {
    const item = montarItem(
      linha({ quantidade_entradas: '30', quantidade_saidas: '12', c1: '118' }),
      contexto(),
    );

    assert.equal(item.quantidade_snapshot, '100');
    assert.equal(item.quantidade_entradas, '30');
    assert.equal(item.quantidade_saidas, '12');
    assert.equal(item.quantidade_teorica_ajustada, '118');
    assert.equal(item.classificacao, CLASSIFICACAO.CONFORME);
  });

  it('sem movimentações, a teórica ajustada é o próprio snapshot', () => {
    const item = montarItem(linha({ c1: '100' }), contexto());
    assert.equal(item.quantidade_teorica_ajustada, '100');
  });

  it('o parâmetro desligado ignora as movimentações registradas', () => {
    // O gestor decidiu que a NF do meio do inventário não entra na conta.
    const item = montarItem(
      linha({ quantidade_entradas: '30', c1: '100' }),
      contexto({ considerarMovimentacoes: false }),
    );

    assert.equal(item.quantidade_teorica_ajustada, '100');
    assert.equal(item.quantidade_entradas, '30', 'a movimentação continua gravada na linha');
    assert.equal(item.classificacao, CLASSIFICACAO.CONFORME);
  });

  it('a movimentação transforma o que pareceria divergência em conforme', () => {
    const semMovimento = montarItem(linha({ c1: '130' }), contexto());
    const comMovimento = montarItem(
      linha({ quantidade_entradas: '30', c1: '130' }), contexto(),
    );

    assert.equal(semMovimento.classificacao, CLASSIFICACAO.SOBRA);
    assert.equal(comMovimento.classificacao, CLASSIFICACAO.CONFORME);
  });
});

describe('RN-21 — valores financeiros', () => {
  it('multiplica a divergência pelo custo e preço do snapshot congelado', () => {
    const item = montarItem(linha({ c1: '90' }), contexto());

    assert.equal(item.quantidade_final, '90');
    assert.equal(item.valor_divergencia_custo, '-100.00');
    assert.equal(item.valor_divergencia_venda, '-250.00');
    assert.equal(item.custo_estimado, false);
  });

  it('sobra produz valor positivo — o sinal acompanha a divergência', () => {
    const item = montarItem(linha({ c1: '105' }), contexto());
    assert.equal(item.valor_divergencia_custo, '50.00');
  });

  it('arredonda o valor em duas casas, a partir do custo com seis', () => {
    const item = montarItem(
      linha({ custo_snapshot: '3.333333', preco_snapshot: '0', c1: '97' }),
      contexto(),
    );
    // -3 × 3,333333 = -9,999999 ⇒ -10,00
    assert.equal(item.valor_divergencia_custo, '-10.00');
  });

  it('item inesperado usa o último custo conhecido e sai marcado como estimado', () => {
    const item = montarItem(
      linha({
        quantidade_snapshot: '0',
        custo_snapshot: null,
        preco_snapshot: null,
        custo_ultimo_conhecido: '8.500000',
        preco_ultimo_conhecido: '19.900000',
        c1: '4',
      }),
      contexto(),
    );

    assert.equal(item.classificacao, CLASSIFICACAO.INESPERADO);
    assert.equal(item.custo_unitario, '8.500000');
    assert.equal(item.valor_divergencia_custo, '34.00');
    assert.equal(item.custo_estimado, true, 'o custo não é o desta loja');
  });

  it('inesperado sem custo em lugar nenhum vale zero, e diz que é estimado', () => {
    // O cadastro de produto não guarda custo. Melhor um zero declarado como
    // estimado do que um número inventado com cara de firme.
    const item = montarItem(
      linha({ quantidade_snapshot: '0', custo_snapshot: null, preco_snapshot: null, c1: '4' }),
      contexto(),
    );

    assert.equal(item.custo_unitario, '0');
    assert.equal(item.valor_divergencia_custo, '0.00');
    assert.equal(item.custo_estimado, true);
  });

  it('custo zero vindo do próprio arquivo não é estimado', () => {
    const item = montarItem(
      linha({ custo_snapshot: '0.000000', preco_snapshot: '0.000000', c1: '90' }),
      contexto(),
    );
    assert.equal(item.custo_estimado, false);
  });
});

describe('criticidade e exigências na linha apurada', () => {
  it('grava código, nome e cor da faixa congelada', () => {
    const item = montarItem(linha({ c1: '90' }), contexto());   // R$ 100 de falta

    assert.equal(item.criticidade_codigo, 'MEDIA');
    assert.equal(item.criticidade_nome, 'Média');
    assert.equal(item.criticidade_cor_hex, '#8F6209');
    // 18/11/2026: a faixa classifica, mas não exige mais justificativa nem evidência.
    assert.equal(item.exige_justificativa, false);
    assert.equal(item.exige_evidencia, false);
  });

  it('item conforme não recebe criticidade nem exigências', () => {
    const item = montarItem(linha({ c1: '100' }), contexto());

    assert.equal(item.criticidade_codigo, null);
    assert.equal(item.exige_justificativa, false);
    assert.equal(item.exige_recontagem, false);
  });
});

describe('recontagem e limite de contagens', () => {
  it('divergência na 1ª rodada volta para a recontagem', () => {
    const item = montarItem(linha({ c1: '90' }), contexto({ rodada: 1 }));
    assert.equal(item.exige_recontagem, true);
  });

  it('divergência confirmada na 2ª rodada não volta', () => {
    const item = montarItem(linha({ c1: '90', c2: '90' }), contexto({ rodada: 2 }));

    assert.equal(item.consenso, CONSENSO.UNANIME);
    assert.equal(item.exige_recontagem, false);
    assert.equal(item.classificacao, CLASSIFICACAO.FALTA);
  });

  it('sem consenso na 2ª rodada dispara a terceira', () => {
    const item = montarItem(linha({ c1: '90', c2: '95' }), contexto({ rodada: 2 }));

    assert.equal(item.consenso, CONSENSO.SEM_CONSENSO);
    assert.equal(item.exige_recontagem, true);
  });

  it('faixa crítica manda reconferir mesmo com as duas contagens iguais', () => {
    const item = montarItem(
      linha({ c1: '50', c2: '50' }),   // R$ 500 de falta ⇒ CRITICA
      contexto({ rodada: 2 }),
    );

    assert.equal(item.criticidade_codigo, 'CRITICA');
    assert.equal(item.exige_recontagem, true);
  });

  it('produto marcado como crítico volta na 2ª rodada', () => {
    const item = montarItem(
      linha({ c1: '99', c2: '99', marcado_critico: true }),   // R$ 10 ⇒ BAIXA
      contexto({ rodada: 2 }),
    );
    assert.equal(item.exige_recontagem, true);
  });

  it('chegando ao teto de contagens, nada mais volta — vira validação manual', () => {
    const item = montarItem(
      linha({ c1: '90', c2: '95', c3: '92' }),
      contexto({ rodada: 3, maximoContagens: 3 }),
    );

    assert.equal(item.consenso, CONSENSO.SEM_CONSENSO);
    assert.equal(item.exige_recontagem, false, 'não há quarta contagem configurada');
    assert.equal(item.requer_validacao_manual, true);
  });
});

describe('a linha apurada guarda o caminho até o número', () => {
  it('preserva cada contagem e diz qual prevaleceu', () => {
    const item = montarItem(linha({ c1: '90', c2: '95', c3: '95' }), contexto({ rodada: 3 }));

    assert.equal(item.quantidade_contagem_1, '90');
    assert.equal(item.quantidade_contagem_2, '95');
    assert.equal(item.quantidade_contagem_3, '95');
    assert.equal(item.quantidade_final, '95');
    assert.equal(item.contagem_final_numero, 3);
    assert.equal(item.consenso, CONSENSO.MAIORIA);
  });

  it('contagem fora do escopo continua nula, e não vira zero', () => {
    const item = montarItem(linha({ c1: '100', c2: null }), contexto({ rodada: 2 }));

    assert.equal(item.quantidade_contagem_2, null);
    assert.equal(item.quantidade_final, '100');
    assert.equal(item.classificacao, CLASSIFICACAO.CONFORME);
  });

  it('devolve o produto_id como string, para não perder precisão de bigint', () => {
    const item = montarItem(linha({ produto_id: 9007199254740993n, c1: '100' }), contexto());
    assert.equal(typeof item.produto_id, 'string');
  });
});
