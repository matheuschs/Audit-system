import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { derivarAlertas, derivarPrioridades } from '../../../src/services/central/prioridades.js';

/** Um panorama "tudo em paz" — cada teste liga só o sinal que quer observar. */
function panorama(sobrescrever = {}) {
  return {
    auditorias: { criticas: 0, atrasadas: 0, proximas_do_prazo: 0 },
    naoConformidades: { total: 0, criticas: 0 },
    lojas: [],
    reincidencias: [],
    ...sobrescrever,
  };
}

const AGORA = new Date('2026-09-08T12:00:00Z');

describe('prioridades de hoje', () => {
  it('não inventa prioridade quando não há nada pendente', () => {
    assert.deepEqual(derivarPrioridades(panorama(), AGORA), []);
  });

  it('não lista item com total zero', () => {
    const itens = derivarPrioridades(panorama({
      auditorias: { criticas: 0, atrasadas: 3, proximas_do_prazo: 0 },
    }), AGORA);
    assert.equal(itens.length, 1);
    assert.equal(itens[0].codigo, 'AUDITORIAS_ATRASADAS');
  });

  it('ordena por urgência: crítico antes de médio', () => {
    const itens = derivarPrioridades(panorama({
      auditorias: { criticas: 2, atrasadas: 0, proximas_do_prazo: 5 },
    }), AGORA);

    assert.deepEqual(
      itens.map((i) => i.codigo),
      ['AUDITORIAS_CRITICAS', 'AUDITORIAS_PROXIMAS_PRAZO'],
    );
  });

  it('corta em cinco — uma lista de prioridades longa não prioriza nada', () => {
    const itens = derivarPrioridades(panorama({
      auditorias: { criticas: 1, atrasadas: 1, proximas_do_prazo: 1 },
      naoConformidades: { total: 10, criticas: 1 },
      reincidencias: [{ ocorrencias: 3 }],
      lojas: [{ loja_id: 1, nome_loja: 'Centro', conformidade: 70, conformidade_anterior: 90, saude: {} }],
    }), AGORA);
    assert.equal(itens.length, 5);
  });

  it('leva o total para o texto, no singular e no plural', () => {
    const [um] = derivarPrioridades(panorama({
      auditorias: { criticas: 0, atrasadas: 1, proximas_do_prazo: 0 },
    }), AGORA);
    assert.match(um.titulo, /1 auditoria atrasada$/);

    const [varios] = derivarPrioridades(panorama({
      auditorias: { criticas: 0, atrasadas: 7, proximas_do_prazo: 0 },
    }), AGORA);
    assert.match(varios.titulo, /7 auditorias atrasadas$/);
  });

  it('auditorias atrasadas apontam para a lista já filtrada, não para a tela crua', () => {
    const [item] = derivarPrioridades(panorama({
      auditorias: { criticas: 0, atrasadas: 3, proximas_do_prazo: 0 },
    }), AGORA);

    assert.match(item.href, /^\/auditorias\?status=/);
    assert.match(item.href, /data_fim=2026-09-07/, 'atrasada é data prevista ANTERIOR a hoje');
  });

  it('nomeia a loja quando a queda é de uma só', () => {
    const [item] = derivarPrioridades(panorama({
      lojas: [
        { loja_id: 1, nome_loja: 'Loja Centro', conformidade: 74, conformidade_anterior: 91, saude: {} },
        { loja_id: 2, nome_loja: 'Loja Norte', conformidade: 95, conformidade_anterior: 95, saude: {} },
      ],
    }), AGORA);

    assert.equal(item.codigo, 'LOJAS_EM_QUEDA');
    assert.match(item.titulo, /Loja Centro/);
  });
});

describe('alertas', () => {
  it('não alerta sobre variação pequena', () => {
    const alertas = derivarAlertas(panorama({
      lojas: [{ loja_id: 1, nome_loja: 'Loja X', conformidade: 89, conformidade_anterior: 91, saude: {} }],
    }));
    assert.deepEqual(alertas, []);
  });

  it('queda grande é crítica; queda moderada é alta', () => {
    const alertas = derivarAlertas(panorama({
      lojas: [
        { loja_id: 1, nome_loja: 'Loja X', conformidade: 74, conformidade_anterior: 91, saude: {} },
        { loja_id: 2, nome_loja: 'Loja Y', conformidade: 84, conformidade_anterior: 90, saude: {} },
      ],
    }));

    const x = alertas.find((a) => a.titulo.includes('Loja X'));
    const y = alertas.find((a) => a.titulo.includes('Loja Y'));
    assert.equal(x.severidade, 'critico');
    assert.equal(y.severidade, 'alto');
    assert.ok(alertas.indexOf(x) < alertas.indexOf(y), 'o mais grave vem primeiro');
  });

  it('aponta concentração de problemas numa única loja', () => {
    const alertas = derivarAlertas(panorama({
      naoConformidades: { total: 100, criticas: 0 },
      lojas: [
        { loja_id: 1, nome_loja: 'Loja X', nao_conformidades: 60, conformidade: 90, conformidade_anterior: 90, saude: {} },
        { loja_id: 2, nome_loja: 'Loja Y', nao_conformidades: 40, conformidade: 90, conformidade_anterior: 90, saude: {} },
      ],
    }));

    const concentracao = alertas.find((a) => a.codigo === 'CONCENTRACAO_DE_PROBLEMAS');
    assert.ok(concentracao);
    assert.match(concentracao.titulo, /Loja X concentra 60%/);
  });

  it('leva a loja com saúde crítica, com link para o histórico dela', () => {
    const alertas = derivarAlertas(panorama({
      lojas: [{
        loja_id: 42, nome_loja: 'Loja Z', conformidade: 60, conformidade_anterior: 61,
        saude: { indice: 41, faixa: { codigo: 'CRITICO' } },
      }],
    }));

    const alerta = alertas.find((a) => a.codigo === 'LOJA_SAUDE_CRITICA');
    assert.match(alerta.titulo, /41\/100/);
    assert.equal(alerta.href, '/lojas/42/historico');
  });

  it('corta em oito para não virar ruído', () => {
    const lojas = Array.from({ length: 20 }, (_, i) => ({
      loja_id: i + 1, nome_loja: `Loja ${i}`, conformidade: 50, conformidade_anterior: 90,
      saude: { indice: 20, faixa: { codigo: 'CRITICO' } },
    }));
    assert.equal(derivarAlertas(panorama({ lojas })).length, 8);
  });
});