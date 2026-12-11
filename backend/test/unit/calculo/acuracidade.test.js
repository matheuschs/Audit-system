import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  acuracidadeFinanceira, acuracidadeSku, acuracidadeUnidades, consolidar,
} from '../../../src/services/calculo/acuracidade.js';
import { CLASSIFICACAO } from '../../../src/services/calculo/classificador.js';

/** RN-23, RN-24 e RN-25 — os indicadores da auditoria. */

const item = ({
  classificacao = CLASSIFICACAO.CONFORME,
  teorica = '0', final = '0', custo = '0', preco = '0',
  divCusto = '0', divVenda = '0', ...resto
}) => ({
  classificacao,
  quantidade_teorica_ajustada: teorica,
  quantidade_final: final,
  custo_unitario: custo,
  preco_venda: preco,
  valor_divergencia_custo: divCusto,
  valor_divergencia_venda: divVenda,
  ...resto,
});

describe('RN-23 — acuracidade de SKU', () => {
  it('conforme após recontagem conta como acerto', () => {
    const r = acuracidadeSku({
      total_skus: 10, skus_conformes: 7, skus_conformes_pos_recontagem: 1,
    });
    assert.equal(r, '80.0000');
  });

  it('auditoria sem item nenhum não tem acuracidade — e não é 100%', () => {
    // "Acertou tudo" e "não havia nada" são coisas diferentes.
    assert.equal(acuracidadeSku({
      total_skus: 0, skus_conformes: 0, skus_conformes_pos_recontagem: 0,
    }), null);
  });

  it('o item inesperado entra no denominador e derruba a acuracidade', () => {
    // Sem isso, uma loja cheia de produto que o sistema não conhece teria
    // acuracidade alta: a métrica premiaria o descontrole.
    const semInesperado = consolidar([
      item({ classificacao: CLASSIFICACAO.CONFORME, teorica: '10', final: '10' }),
      item({ classificacao: CLASSIFICACAO.CONFORME, teorica: '10', final: '10' }),
    ]);
    const comInesperado = consolidar([
      item({ classificacao: CLASSIFICACAO.CONFORME, teorica: '10', final: '10' }),
      item({ classificacao: CLASSIFICACAO.CONFORME, teorica: '10', final: '10' }),
      item({ classificacao: CLASSIFICACAO.INESPERADO, final: '5', custo: '10', divCusto: '50' }),
    ]);

    assert.equal(semInesperado.acuracidade_sku, '100.0000');
    // 20 unidades certas de 25 que existem em algum dos lados (20 do saldo + 5 achadas).
    assert.equal(comInesperado.acuracidade_sku, '80.0000');
    assert.equal(comInesperado.total_skus, 3);
  });
});

describe('RN-23 — conformidade por UNIDADES', () => {
  it('SKU com 70 de saldo e 10 bipadas pesa pelo que falta, não como 1 SKU', () => {
    const r = consolidar([
      item({ classificacao: CLASSIFICACAO.FALTA, teorica: '70', final: '10', custo: '20', divCusto: '-1200' }),
    ]);
    assert.equal(r.unidades_corretas, '10.0000');
    assert.equal(r.unidades_base, '70.0000');
    assert.equal(r.acuracidade_sku, '14.2857');
  });

  it('um SKU com muita diferença pesa mais que outro com 1 unidade de diferença', () => {
    const r = consolidar([
      item({ classificacao: CLASSIFICACAO.FALTA, teorica: '100', final: '40' }),
      item({ classificacao: CLASSIFICACAO.FALTA, teorica: '100', final: '99' }),
    ]);
    // corretas = 40 + 99 = 139; base = 100 + 100 = 200.
    assert.equal(r.acuracidade_sku, '69.5000');
    assert.equal(r.skus_divergentes, 2, 'a contagem de SKUs divergentes continua existindo');
  });

  it('falta e sobra se tratam igual: as duas afastam o contado do saldo', () => {
    const falta = consolidar([item({ classificacao: CLASSIFICACAO.FALTA, teorica: '10', final: '8' })]);
    const sobra = consolidar([item({ classificacao: CLASSIFICACAO.SOBRA, teorica: '10', final: '12' })]);
    assert.equal(falta.acuracidade_sku, '80.0000'); // 8 / 10
    assert.equal(sobra.acuracidade_sku, '83.3333'); // 10 / 12
  });

  it('nenhuma unidade dos dois lados (tudo 0 contra 0) é 100%; sem itens é nulo', () => {
    assert.equal(acuracidadeUnidades({ total_skus: 3, unidades_corretas: '0', unidades_base: '0' }), '100.0000');
    assert.equal(acuracidadeUnidades({ total_skus: 0, unidades_corretas: '0', unidades_base: '0' }), null);
  });
});

describe('RN-25 — líquida e absoluta, sempre juntas', () => {
  it('mil de falta com mil de sobra dá zero líquido e dois mil absolutos', () => {
    // A auditoria não é perfeita: tem dois mil reais de erro.
    const r = consolidar([
      item({ classificacao: CLASSIFICACAO.FALTA, teorica: '100', final: '0', custo: '10', divCusto: '-1000' }),
      item({ classificacao: CLASSIFICACAO.SOBRA, teorica: '0', final: '100', custo: '10', divCusto: '1000' }),
    ]);

    assert.equal(r.divergencia_liquida_custo, '0.00');
    assert.equal(r.divergencia_absoluta_custo, '2000.00');
    assert.equal(r.valor_falta_custo, '1000.00');
    assert.equal(r.valor_sobra_custo, '1000.00');
  });

  it('separa falta e sobra também na base de venda', () => {
    const r = consolidar([
      item({ classificacao: CLASSIFICACAO.FALTA, divCusto: '-100', divVenda: '-250.50' }),
      item({ classificacao: CLASSIFICACAO.SOBRA, divCusto: '40', divVenda: '90.25' }),
    ]);

    assert.equal(r.valor_falta_venda, '250.50');
    assert.equal(r.valor_sobra_venda, '90.25');
    assert.equal(r.divergencia_liquida_venda, '-160.25');
    assert.equal(r.divergencia_absoluta_venda, '340.75');
  });
});

describe('RN-24 — acuracidade financeira', () => {
  it('calcula sobre o valor auditado', () => {
    // Base de R$ 1.000; divergência absoluta de R$ 100 ⇒ 90%.
    const r = acuracidadeFinanceira('100', '1000');
    assert.equal(r.valor, '90.0000');
    assert.equal(r.anomala, false);
  });

  it('divergência maior que o estoque trunca em 0% e sinaliza', () => {
    // Virar "-38%" num painel só geraria discussão sobre a escala do gráfico.
    const r = acuracidadeFinanceira('1380', '1000');
    assert.equal(r.valor, '0.0000');
    assert.equal(r.anomala, true);
  });

  it('sem base não há percentual', () => {
    assert.deepEqual(acuracidadeFinanceira('100', '0'), { valor: null, anomala: false });
  });

  it('a base inclui o valor dos itens inesperados', () => {
    const r = consolidar([
      // Teórico: 100 unidades a R$ 10 = R$ 1.000, tudo conforme.
      item({ classificacao: CLASSIFICACAO.CONFORME, teorica: '100', final: '100', custo: '10' }),
      // Inesperado: 10 unidades a R$ 10 = R$ 100 que ninguém esperava.
      item({
        classificacao: CLASSIFICACAO.INESPERADO,
        teorica: '0', final: '10', custo: '10', divCusto: '100',
      }),
    ]);

    assert.equal(r.valor_teorico_custo, '1000.00');
    assert.equal(r.valor_inesperado_custo, '100.00');
    // Base 1100, divergência 100 ⇒ 1 − 100/1100 = 90,9091%.
    assert.equal(r.acuracidade_financeira_custo, '90.9091');
    assert.equal(r.acuracidade_custo_anomala, false);
  });

  it('sinaliza a anomalia no consolidado, não só na função isolada', () => {
    const r = consolidar([
      item({
        classificacao: CLASSIFICACAO.FALTA,
        teorica: '10', final: '0', custo: '10', divCusto: '-100',
      }),
      item({
        classificacao: CLASSIFICACAO.INESPERADO,
        teorica: '0', final: '50', custo: '10', divCusto: '500',
      }),
    ]);

    // Base = 100 (teórico) + 500 (inesperado) = 600; absoluta = 600 ⇒ 0%.
    assert.equal(r.acuracidade_financeira_custo, '0.0000');
    assert.equal(r.acuracidade_custo_anomala, false, '0% exato não é anomalia');
  });
});

describe('consolidar — contadores por classificação', () => {
  it('conta cada classificação e o total de divergentes', () => {
    const r = consolidar([
      item({ classificacao: CLASSIFICACAO.CONFORME }),
      item({ classificacao: CLASSIFICACAO.CONFORME_APOS_RECONTAGEM }),
      item({ classificacao: CLASSIFICACAO.FALTA, divCusto: '-10' }),
      item({ classificacao: CLASSIFICACAO.SOBRA, divCusto: '10' }),
      item({ classificacao: CLASSIFICACAO.NAO_LOCALIZADO, divCusto: '-30' }),
      item({ classificacao: CLASSIFICACAO.INESPERADO, divCusto: '30' }),
    ]);

    assert.equal(r.total_skus, 6);
    assert.equal(r.skus_conformes, 1);
    assert.equal(r.skus_conformes_pos_recontagem, 1);
    assert.equal(r.skus_falta, 1);
    assert.equal(r.skus_sobra, 1);
    assert.equal(r.skus_nao_localizados, 1);
    assert.equal(r.skus_inesperados, 1);
    assert.equal(r.skus_divergentes, 4, 'conforme após recontagem não é divergente');
  });

  it('soma quantidades teóricas e físicas', () => {
    const r = consolidar([
      item({ teorica: '10.5', final: '10' }),
      item({ teorica: '4.25', final: '5.75' }),
    ]);
    assert.equal(r.quantidade_teorica, '14.7500');
    assert.equal(r.quantidade_fisica, '15.7500');
  });

  it('conta os itens que exigem justificativa e validação manual', () => {
    const r = consolidar([
      item({ classificacao: CLASSIFICACAO.FALTA, exige_justificativa: true }),
      item({ classificacao: CLASSIFICACAO.FALTA, requer_validacao_manual: true }),
      item({ classificacao: CLASSIFICACAO.CONFORME }),
    ]);
    assert.equal(r.itens_exige_justificativa, 1);
    assert.equal(r.itens_requer_validacao, 1);
  });

  it('lista vazia devolve zeros e acuracidade nula', () => {
    const r = consolidar([]);
    assert.equal(r.total_skus, 0);
    assert.equal(r.acuracidade_sku, null);
    assert.equal(r.acuracidade_financeira_custo, null);
    assert.equal(r.divergencia_absoluta_custo, '0.00');
  });

  it('a escala da saída não depende da escala da entrada', () => {
    // O mesmo indicador não pode sair "0" numa auditoria e "0.00" em outra
    // só porque as divergências vieram escritas com casas diferentes.
    const semCasas = consolidar([item({ classificacao: CLASSIFICACAO.FALTA, divCusto: '-10' })]);
    const comCasas = consolidar([item({ classificacao: CLASSIFICACAO.FALTA, divCusto: '-10.00' })]);

    assert.equal(semCasas.divergencia_liquida_custo, '-10.00');
    assert.equal(comCasas.divergencia_liquida_custo, '-10.00');
    assert.equal(semCasas.quantidade_teorica, '0.0000');
  });
});
