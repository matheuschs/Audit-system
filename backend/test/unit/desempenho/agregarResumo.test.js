import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { agregarResumo } from '../../../src/services/desempenho/desempenhoService.js';

/**
 * `agregarResumo` é a parte pura de "Meu Desempenho" — recebe linhas já
 * juntadas (participação + sessão + indicador) e produz o resumo. Testada
 * isolada do banco pelo mesmo motivo de `conformidade.js`: os cenários que
 * importam (auditoria atrasada, sem sessão calculada ainda, não-conformidade
 * de auditoria compartilhada) não precisam de um Postgres de verdade.
 */

const HOJE = new Date('2026-09-15T12:00:00Z');

function linha(sobrepor = {}) {
  return {
    status: 'FINALIZADA',
    data_prevista: '2026-09-01',
    sessao_id: 1,
    segundos_total: 3600,
    segundos_ativo: 3000,
    segundos_inativo: 600,
    produtos_distintos: 50,
    scans: 55,
    versao_calculo: 1,
    skus_divergentes: null,
    total_auditores: null,
    acuracidade_sku: null,
    loja_id: 1,
    total_skus: null,
    areas: 1,
    ...sobrepor,
  };
}

function medianas(mapa) {
  return new Map(Object.entries(mapa).map(([lojaId, valor]) => [Number(lojaId), valor]));
}

describe('agregarResumo', () => {
  it('conta concluídas, em andamento e atrasadas separadamente', () => {
    const linhas = [
      linha({ status: 'FINALIZADA' }),
      linha({ status: 'EM_ANALISE', data_prevista: '2026-09-20' }),
      linha({ status: 'EM_CONTAGEM', data_prevista: '2026-09-01' }), // atrasada
    ];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.auditorias.total, 3);
    assert.equal(r.auditorias.concluidas, 1);
    assert.equal(r.auditorias.em_andamento, 2);
    assert.equal(r.auditorias.atrasadas, 1);
  });

  it('uma auditoria finalizada não conta como atrasada mesmo com data_prevista antiga', () => {
    const linhas = [linha({ status: 'FINALIZADA', data_prevista: '2020-01-01' })];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.auditorias.atrasadas, 0);
  });

  it('tempo médio é a média das sessões que já têm cálculo', () => {
    const linhas = [
      linha({ segundos_ativo: 3000 }),
      linha({ segundos_ativo: 5000 }),
    ];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.tempo.medio_ativo_seg, 4000);
  });

  it('sem sessão calculada (auditoria agendada, sem trabalho ainda) não distorce a média', () => {
    const linhas = [
      linha({ segundos_ativo: 3000 }),
      linha({ sessao_id: null, segundos_total: null, segundos_ativo: null, segundos_inativo: null }),
    ];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.tempo.medio_ativo_seg, 3000);
    assert.equal(r.tempo.sessoes_calculadas, 1);
  });

  it('não-conformidade de auditoria com um só auditor é atribuível individualmente', () => {
    const linhas = [linha({ skus_divergentes: 8, total_auditores: 1 })];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.nao_conformidades.total_nas_auditorias, 8);
    assert.equal(r.nao_conformidades.atribuiveis_individualmente, 8);
  });

  it('não-conformidade de auditoria com vários auditores entra no total, não no individual', () => {
    const linhas = [linha({ skus_divergentes: 8, total_auditores: 3 })];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.nao_conformidades.total_nas_auditorias, 8);
    assert.equal(r.nao_conformidades.atribuiveis_individualmente, 0);
  });

  it('itens por hora usa o tempo ativo somado, não a média', () => {
    const linhas = [
      linha({ produtos_distintos: 30, scans: 30, segundos_ativo: 3600 }),
      linha({ produtos_distintos: 30, scans: 30, segundos_ativo: 3600 }),
    ];
    const r = agregarResumo(linhas, HOJE);
    assert.equal(r.produtividade.itens_avaliados, 60);
    // 60 bipagens em 2h de ativo = 30 itens/hora.
    assert.equal(r.produtividade.itens_por_hora, 30);
  });

  it('bipar o mesmo produto duas vezes conta as duas vezes na produtividade', () => {
    // 30 produtos distintos, mas 60 bipagens (cada um bipado duas vezes), em 1h ativa.
    const r = agregarResumo([linha({ produtos_distintos: 30, scans: 60, segundos_ativo: 3600 })], HOJE);
    assert.equal(r.produtividade.itens_avaliados, 30, 'distintos seguem sendo distintos');
    assert.equal(r.produtividade.itens_por_hora, 60);
  });

  it('lista vazia não quebra e não inventa dado', () => {
    const r = agregarResumo([], HOJE);
    assert.equal(r.auditorias.total, 0);
    assert.equal(r.tempo.medio_ativo_seg, null);
    assert.equal(r.produtividade.itens_por_hora, null);
    assert.deepEqual(r.complexidade, {
      classificadas: 0,
      distribuicao: { BAIXA: 0, MEDIA: 0, ALTA: 0 },
      nivel_medio: null,
      produtividade_por_nivel: [],
    });
  });

  describe('complexidade (Fase 9)', () => {
    it('sem medianas de loja (parâmetro omitido), não classifica nenhuma linha', () => {
      const linhas = [linha({ total_skus: 500 })];
      const r = agregarResumo(linhas, HOJE);
      assert.equal(r.complexidade.classificadas, 0);
      assert.equal(r.complexidade.nivel_medio, null);
    });

    it('classifica cada linha pela mediana da própria loja e monta a distribuição', () => {
      const m = medianas({ 1: { amostras: 5, mediana: 100 } });
      const linhas = [
        linha({ total_skus: 50 }), // BAIXA
        linha({ total_skus: 110 }), // MEDIA
        linha({ total_skus: 500 }), // ALTA
      ];
      const r = agregarResumo(linhas, HOJE, m);
      assert.equal(r.complexidade.classificadas, 3);
      assert.deepEqual(r.complexidade.distribuicao, { BAIXA: 1, MEDIA: 1, ALTA: 1 });
      assert.equal(r.complexidade.nivel_medio, 'MEDIA');
    });

    it('produtividade por nível soma itens/tempo ativo só das linhas com sessão', () => {
      const m = medianas({ 1: { amostras: 5, mediana: 100 } });
      const linhas = [
        linha({ total_skus: 500, produtos_distintos: 40, scans: 40, segundos_ativo: 3600 }), // ALTA
        linha({ total_skus: 480, produtos_distintos: 20, scans: 20, segundos_ativo: 3600 }), // ALTA
        linha({ total_skus: 50, sessao_id: null, segundos_ativo: null, produtos_distintos: 0, scans: 0 }), // BAIXA, sem sessão
      ];
      const r = agregarResumo(linhas, HOJE, m);
      assert.equal(r.complexidade.classificadas, 3);
      assert.deepEqual(r.complexidade.distribuicao, { BAIXA: 1, MEDIA: 0, ALTA: 2 });
      // 60 itens em 2h de ativo = 30 itens/hora, só a partir das duas ALTA.
      assert.deepEqual(r.complexidade.produtividade_por_nivel, [
        { nivel: 'ALTA', auditorias: 2, itens_por_hora: 30 },
      ]);
    });

    it('total de SKUs sem histórico suficiente na loja não conta como classificada', () => {
      const m = medianas({ 1: { amostras: 1, mediana: 100 } });
      const linhas = [linha({ total_skus: 500 })];
      const r = agregarResumo(linhas, HOJE, m);
      assert.equal(r.complexidade.classificadas, 0);
    });

    it('classificada mas com tempo ativo zerado (sessão de um evento só) não entra em produtividade_por_nivel', () => {
      // Bug real achado na validação visual: um único scan cria sessão com
      // `segundos_ativo: 0` (sem intervalo pra medir) — `produtividade()`
      // devolve `null`, e o frontend chamava `.toFixed()` nele direto.
      const m = medianas({ 1: { amostras: 5, mediana: 100 } });
      const linhas = [linha({ total_skus: 500, segundos_ativo: 0, produtos_distintos: 1 })];
      const r = agregarResumo(linhas, HOJE, m);
      assert.equal(r.complexidade.classificadas, 1);
      assert.deepEqual(r.complexidade.produtividade_por_nivel, []);
    });
  });
});
