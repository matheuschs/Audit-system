import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  calcularSaudeLoja, dimensoesDaLoja, faixaDaSaude,
} from '../../../src/services/central/saudeLoja.js';

/**
 * Índice de saúde da loja — a fórmula documentada em `saudeLoja.js`.
 *
 * As linhas de entrada imitam o formato de `centralRepo.saudeLojas`: números
 * chegam do driver `pg` como STRING em colunas NUMERIC/BIGINT, então os
 * fixtures usam string de propósito nos campos que o banco devolveria assim.
 */

const lojaBase = {
  auditorias: '4',
  auditorias_anterior: '4',
  auditorias_abertas: '0',
  auditorias_atrasadas: '0',
  concluidas_no_prazo: '4',
  concluidas_com_inicio: '4',
  conformidade: '98.0000',
  conformidade_anterior: '98.0000',
  nao_conformidades: '100',
  nao_conformidades_graves: '0',
  tratativas_abertas: '0',
  tratativas_total: '0',
};

describe('índice de saúde da loja', () => {
  it('loja impecável fica perto de 100 e na faixa saudável', () => {
    const { indice, faixa } = calcularSaudeLoja({
      ...lojaBase, conformidade: '100.0000', conformidade_anterior: '100.0000', nao_conformidades: '0',
    });
    assert.ok(indice >= 85, `esperava >= 85, veio ${indice}`);
    assert.equal(faixa.codigo, 'SAUDAVEL');
  });

  it('devolve null — não zero — para loja sem auditoria e sem nada em aberto', () => {
    const { indice, faixa } = calcularSaudeLoja({
      ...lojaBase, auditorias: '0', auditorias_abertas: '0',
    });
    assert.equal(indice, null, '"não sei" e "está mal" não podem virar o mesmo número');
    assert.equal(faixa, null);
  });

  it('dimensão sem dado é excluída e os pesos são renormalizados', () => {
    const { dimensoes, pesos_aplicados: pesos } = calcularSaudeLoja({
      ...lojaBase, conformidade_anterior: null, tratativas_total: '0',
    });

    assert.equal(dimensoes.evolucao, null, 'sem período anterior não há evolução');
    assert.equal(dimensoes.tratativa, null, 'sem tratativa a fazer, a dimensão não é observável');
    assert.ok(!('evolucao' in pesos));
    assert.ok(!('tratativa' in pesos));

    const soma = Object.values(pesos).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(soma - 1) < 0.001, `pesos renormalizados deveriam somar 1, somaram ${soma}`);
  });

  it('penaliza auditoria atrasada em aberto mesmo com histórico de prazo perfeito', () => {
    const semAtraso = dimensoesDaLoja(lojaBase);
    const comAtraso = dimensoesDaLoja({ ...lojaBase, auditorias_abertas: '2', auditorias_atrasadas: '2' });

    assert.equal(semAtraso.prazo, 100);
    assert.equal(comAtraso.prazo, 60, '2 atrasos = 100 − 2 × 20');
  });

  it('não deixa a penalidade de prazo passar de zero', () => {
    const { prazo } = dimensoesDaLoja({ ...lojaBase, auditorias_abertas: '9', auditorias_atrasadas: '9' });
    assert.equal(prazo, 0);
  });

  it('risco cai conforme a fração de não conformidades graves', () => {
    const { risco } = dimensoesDaLoja({
      ...lojaBase, nao_conformidades: '100', nao_conformidades_graves: '25',
    });
    assert.equal(risco, 75);
  });

  it('risco é 100 quando a apuração aconteceu e não achou não conformidade', () => {
    const { risco } = dimensoesDaLoja({ ...lojaBase, nao_conformidades: '0', nao_conformidades_graves: '0' });
    assert.equal(risco, 100, 'apurou e não achou nada é o melhor caso, não "desconhecido"');
  });

  it('evolução é neutra (50) quando a conformidade não mudou', () => {
    const { evolucao } = dimensoesDaLoja(lojaBase);
    assert.equal(evolucao, 50);
  });

  it('evolução satura em 0 e 100 a partir de 10 pontos de variação', () => {
    const subiu = dimensoesDaLoja({ ...lojaBase, conformidade: '95', conformidade_anterior: '80' });
    const caiu = dimensoesDaLoja({ ...lojaBase, conformidade: '80', conformidade_anterior: '95' });
    assert.equal(subiu.evolucao, 100);
    assert.equal(caiu.evolucao, 0);
  });

  it('reincidência tira 10 pontos por produto reincidente, com piso em zero', () => {
    assert.equal(dimensoesDaLoja(lojaBase, 3).reincidencia, 70);
    assert.equal(dimensoesDaLoja(lojaBase, 40).reincidencia, 0);
  });

  it('pesos vindos do parâmetro mudam o resultado', () => {
    const loja = { ...lojaBase, conformidade: '60', conformidade_anterior: '60' };
    const padrao = calcularSaudeLoja(loja);
    const conformidadeManda = calcularSaudeLoja(loja, {
      pesos: { conformidade: 0.9, risco: 0.02, prazo: 0.02, tratativa: 0.02, reincidencia: 0.02, evolucao: 0.02 },
    });
    assert.ok(
      conformidadeManda.indice < padrao.indice,
      'com conformidade valendo 90%, uma loja de 60% de conformidade tem de cair',
    );
  });

  it('classifica as três faixas nos limites exatos', () => {
    assert.equal(faixaDaSaude(85).codigo, 'SAUDAVEL');
    assert.equal(faixaDaSaude(84).codigo, 'ATENCAO');
    assert.equal(faixaDaSaude(70).codigo, 'ATENCAO');
    assert.equal(faixaDaSaude(69).codigo, 'CRITICO');
    assert.equal(faixaDaSaude(null), null);
  });
});