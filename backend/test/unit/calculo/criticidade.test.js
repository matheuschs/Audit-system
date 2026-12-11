import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  classificarCriticidade, faixasCobremTudo,
} from '../../../src/services/calculo/criticidade.js';
import { CLASSIFICACAO } from '../../../src/services/calculo/classificador.js';

/** RN-22 — criticidade a partir das faixas CONGELADAS na auditoria. */

// As mesmas faixas padrão do sistema, no formato em que ficam congeladas.
const FAIXAS = [
  { codigo: 'BAIXA', nome: 'Baixa', cor_hex: '#0F7452', ordem: 1, valor_min: '0', valor_max: '50', exige_justificativa: false, exige_evidencia: false, exige_terceira_contagem: false },
  { codigo: 'MEDIA', nome: 'Média', cor_hex: '#8F6209', ordem: 2, valor_min: '50', valor_max: '250', exige_justificativa: true, exige_evidencia: false, exige_terceira_contagem: false },
  { codigo: 'ALTA', nome: 'Alta', cor_hex: '#C1562A', ordem: 3, valor_min: '250', valor_max: '1000', exige_justificativa: true, exige_evidencia: true, exige_terceira_contagem: false },
  { codigo: 'CRITICA', nome: 'Crítica', cor_hex: '#7B1A1A', ordem: 4, valor_min: '1000', valor_max: null, exige_justificativa: true, exige_evidencia: true, exige_terceira_contagem: true },
];

const classificar = (valorCusto, extras = {}) =>
  classificarCriticidade({
    classificacao: CLASSIFICACAO.FALTA,
    valorDivergenciaCusto: valorCusto,
    faixas: FAIXAS,
    ...extras,
  });

describe('RN-22 — faixa por valor da divergência', () => {
  it('encaixa cada valor na sua faixa', () => {
    assert.equal(classificar('-10').codigo, 'BAIXA');
    assert.equal(classificar('-120').codigo, 'MEDIA');
    assert.equal(classificar('-600').codigo, 'ALTA');
    assert.equal(classificar('-5000').codigo, 'CRITICA');
  });

  it('usa o valor ABSOLUTO: sobra de R$ 600 é tão crítica quanto falta de R$ 600', () => {
    assert.equal(classificar('600').codigo, classificar('-600').codigo);
  });

  it('as faixas são semiabertas — a fronteira pertence à de cima', () => {
    assert.equal(classificar('-49.99').codigo, 'BAIXA');
    assert.equal(classificar('-50').codigo, 'MEDIA');
    assert.equal(classificar('-249.99').codigo, 'MEDIA');
    assert.equal(classificar('-250').codigo, 'ALTA');
  });

  it('a faixa sem teto absorve qualquer valor acima dela', () => {
    assert.equal(classificar('-99999999.99').codigo, 'CRITICA');
  });

  it('traz nome e cor congelados junto, não só o código', () => {
    // O relatório precisa exibir a faixa como ela era, mesmo que a atual
    // tenha sido renomeada depois (RN-06).
    const r = classificar('-600');
    assert.equal(r.nome, 'Alta');
    assert.equal(r.cor_hex, '#C1562A');
    assert.equal(r.ordem, 3);
  });

  it('a ordem declarada é respeitada mesmo com as faixas embaralhadas', () => {
    const embaralhadas = [FAIXAS[3], FAIXAS[0], FAIXAS[2], FAIXAS[1]];
    const r = classificarCriticidade({
      classificacao: CLASSIFICACAO.FALTA,
      valorDivergenciaCusto: '-120',
      faixas: embaralhadas,
    });
    assert.equal(r.codigo, 'MEDIA');
  });
});

describe('RN-22 — item conforme não tem criticidade', () => {
  for (const classificacao of [
    CLASSIFICACAO.CONFORME, CLASSIFICACAO.CONFORME_APOS_RECONTAGEM,
  ]) {
    it(`${classificacao} sai sem faixa e sem exigências`, () => {
      const r = classificarCriticidade({
        classificacao,
        valorDivergenciaCusto: '-5000',
        faixas: FAIXAS,
      });

      assert.equal(r.codigo, null);
      assert.equal(r.exige_justificativa, false);
      assert.equal(r.exige_evidencia, false);
      assert.equal(r.exige_terceira_contagem, false);
    });
  }
});

describe('RN-22 — base de cálculo configurável', () => {
  it('usa o valor a preço de venda quando a base é VENDA', () => {
    const r = classificarCriticidade({
      classificacao: CLASSIFICACAO.FALTA,
      valorDivergenciaCusto: '-10',      // seria BAIXA
      valorDivergenciaVenda: '-600',     // é ALTA
      faixas: FAIXAS,
      base: 'VENDA',
    });
    assert.equal(r.codigo, 'ALTA');
  });
});

describe('RN-22 — exigências congeladas na linha', () => {
  it('propaga justificativa, evidência e terceira contagem da faixa', () => {
    const critica = classificar('-5000');
    assert.deepEqual(
      {
        j: critica.exige_justificativa,
        e: critica.exige_evidencia,
        t: critica.exige_terceira_contagem,
      },
      { j: true, e: true, t: true },
    );

    const baixa = classificar('-10');
    assert.deepEqual(
      { j: baixa.exige_justificativa, e: baixa.exige_evidencia, t: baixa.exige_terceira_contagem },
      { j: false, e: false, t: false },
    );
  });
});

describe('faixas incompletas', () => {
  it('valor acima do último teto fica sem criticidade — e é detectável', () => {
    const semTeto = FAIXAS.map((f) => (f.valor_max === null ? { ...f, valor_max: '1000' } : f));

    assert.equal(faixasCobremTudo(FAIXAS), true);
    assert.equal(faixasCobremTudo(semTeto), false);

    const r = classificarCriticidade({
      classificacao: CLASSIFICACAO.FALTA,
      valorDivergenciaCusto: '-50000',
      faixas: semTeto,
    });
    assert.equal(r.codigo, null, 'a maior divergência da auditoria ficaria sem faixa');
  });

  it('sem faixa nenhuma configurada, não quebra', () => {
    const r = classificarCriticidade({
      classificacao: CLASSIFICACAO.FALTA,
      valorDivergenciaCusto: '-100',
      faixas: [],
    });
    assert.equal(r.codigo, null);
  });
});
