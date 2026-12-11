import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  qualidadeGeral,
  resumirEvidencias,
  resumirRevisoes,
} from '../../../src/services/calculo/qualidade.js';

describe('resumirEvidencias', () => {
  it('taxa de aprovação considera só evidências vinculadas a justificativa avaliada', () => {
    const linhas = [
      { justificativa_id: 1, status_justificativa: 'APROVADA' },
      { justificativa_id: 2, status_justificativa: 'APROVADA' },
      { justificativa_id: 3, status_justificativa: 'REPROVADA' },
      { justificativa_id: 4, status_justificativa: 'PENDENTE' },
      { justificativa_id: null, status_justificativa: null },
    ];
    const r = resumirEvidencias(linhas);
    assert.equal(r.enviadas, 5);
    assert.equal(r.sem_vinculo, 1);
    assert.equal(r.avaliadas, 3);
    assert.equal(r.aprovadas, 2);
    assert.equal(r.reprovadas, 1);
    assert.equal(r.taxa_aprovacao, 2 / 3);
  });

  it('null — não zero — quando nenhuma evidência foi avaliada ainda', () => {
    const r = resumirEvidencias([
      { justificativa_id: 1, status_justificativa: 'PENDENTE' },
      { justificativa_id: null, status_justificativa: null },
    ]);
    assert.equal(r.taxa_aprovacao, null);
  });

  it('lista vazia (perfil sem evidencia.enviar, ex. AUDITOR) não quebra', () => {
    const r = resumirEvidencias([]);
    assert.equal(r.enviadas, 0);
    assert.equal(r.taxa_aprovacao, null);
  });
});

describe('resumirRevisoes', () => {
  it('conta auditoria como "com revisão" quando teve devolução ou reprovação em qualquer etapa', () => {
    const aprovacoes = new Map([
      [1, [{ decisao: 'APROVADA' }]],
      [2, [{ decisao: 'DEVOLVIDA' }, { decisao: 'APROVADA' }]],
      [3, [{ decisao: 'REPROVADA' }]],
    ]);
    const r = resumirRevisoes([1, 2, 3], aprovacoes, new Map());
    assert.equal(r.auditorias_avaliadas, 3);
    assert.equal(r.com_revisao, 2);
    assert.equal(r.devolvidas, 1);
    assert.equal(r.reprovadas, 1);
    assert.equal(r.taxa_aprovacao_inicial, 1 / 3);
  });

  it('auditoria sem nenhuma decisão de aprovação ainda fica fora do denominador', () => {
    const aprovacoes = new Map([[1, [{ decisao: 'APROVADA' }]]]);
    // Auditoria 2 não tem nenhuma linha em `aprovacoes` — ainda em contagem,
    // por exemplo.
    const r = resumirRevisoes([1, 2], aprovacoes, new Map());
    assert.equal(r.auditorias_avaliadas, 1);
    assert.equal(r.taxa_aprovacao_inicial, 1);
  });

  it('soma reaberturas das auditorias informadas', () => {
    const reaberturas = new Map([[1, 2], [2, 1]]);
    const r = resumirRevisoes([1, 2], new Map(), reaberturas);
    assert.equal(r.reaberturas, 3);
  });

  it('null quando nenhuma auditoria do período tem decisão de aprovação', () => {
    const r = resumirRevisoes([1, 2], new Map(), new Map());
    assert.equal(r.taxa_aprovacao_inicial, null);
  });

  it('lista vazia não quebra', () => {
    const r = resumirRevisoes([], new Map(), new Map());
    assert.equal(r.auditorias_avaliadas, 0);
    assert.equal(r.taxa_aprovacao_inicial, null);
    assert.equal(r.reaberturas, 0);
  });
});

describe('qualidadeGeral', () => {
  it('média dos dois componentes quando ambos existem', () => {
    // acuracidade em pontos percentuais (0-100), taxa em fração (0-1).
    const q = qualidadeGeral({ acuracidadeSkuMedia: 90, taxaAprovacaoInicial: 0.8 });
    assert.equal(q, (90 + 80) / 2);
  });

  it('usa só o componente disponível quando falta um', () => {
    assert.equal(qualidadeGeral({ acuracidadeSkuMedia: 95, taxaAprovacaoInicial: null }), 95);
    assert.equal(qualidadeGeral({ acuracidadeSkuMedia: null, taxaAprovacaoInicial: 0.5 }), 50);
  });

  it('null — não zero — quando faltam os dois componentes', () => {
    assert.equal(qualidadeGeral({ acuracidadeSkuMedia: null, taxaAprovacaoInicial: null }), null);
  });
});
