import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { calcularRanking } from '../../../src/services/calculo/ranking.js';

function linha(usuario_id, sobrepor = {}) {
  return {
    usuario_id,
    usuario_nome: `Auditor ${usuario_id}`,
    resumo: {
      auditorias: { total: 4, concluidas: 3, em_andamento: 1, atrasadas: 0 },
      qualidade: 90,
      evidencias: { taxa_aprovacao: null },
      produtividade: { itens_por_hora: 20 },
      ...sobrepor,
    },
  };
}

describe('calcularRanking', () => {
  it('quem tem qualidade e pontualidade melhores fica em primeiro', () => {
    const linhas = [
      linha(1, { qualidade: 70, auditorias: { total: 4, concluidas: 3, em_andamento: 1, atrasadas: 2 } }),
      linha(2, { qualidade: 95, auditorias: { total: 4, concluidas: 4, em_andamento: 0, atrasadas: 0 } }),
    ];
    const r = calcularRanking(linhas);
    assert.equal(r[0].usuario_id, 2);
    assert.equal(r[0].posicao, 1);
    assert.equal(r[1].posicao, 2);
  });

  it('produtividade mais alta não vence sozinha contra qualidade muito pior', () => {
    // Auditor rápido, mas com qualidade ruim; auditor mais devagar, qualidade ótima.
    const rapido = linha(1, { qualidade: 40, produtividade: { itens_por_hora: 100 } });
    const cuidadoso = linha(2, { qualidade: 98, produtividade: { itens_por_hora: 20 } });
    const r = calcularRanking([rapido, cuidadoso]);
    assert.equal(r[0].usuario_id, 2, 'qualidade deveria pesar mais que velocidade');
  });

  it('componente ausente é excluído, não vira zero', () => {
    const semEvidencia = linha(1, { evidencias: { taxa_aprovacao: null } });
    const comEvidenciaRuim = linha(2, { evidencias: { taxa_aprovacao: 0 } });
    const r = calcularRanking([semEvidencia, comEvidenciaRuim]);
    const semEv = r.find((l) => l.usuario_id === 1);
    const comEvRuim = r.find((l) => l.usuario_id === 2);
    // A ausência não penaliza; taxa 0% (avaliada e reprovada) penaliza.
    assert.ok(semEv.indice_ranking > comEvRuim.indice_ranking);
  });

  it('sem nenhum componente disponível, índice e posição ficam null', () => {
    const vazio = linha(1, {
      qualidade: null,
      auditorias: { total: 0, concluidas: 0, em_andamento: 0, atrasadas: 0 },
      evidencias: { taxa_aprovacao: null },
      produtividade: { itens_por_hora: null },
    });
    const r = calcularRanking([vazio]);
    assert.equal(r[0].indice_ranking, null);
    assert.equal(r[0].posicao, null);
  });

  it('produtividade é normalizada contra o máximo da própria equipe', () => {
    const a = linha(1, { produtividade: { itens_por_hora: 10 }, qualidade: 80 });
    const b = linha(2, { produtividade: { itens_por_hora: 40 }, qualidade: 80 });
    const r = calcularRanking([a, b]);
    // b tem produtividade igual ao máximo (100 normalizado), a tem 25% disso.
    const rb = r.find((l) => l.usuario_id === 2);
    const ra = r.find((l) => l.usuario_id === 1);
    assert.ok(rb.indice_ranking > ra.indice_ranking);
  });

  it('lista vazia não quebra', () => {
    assert.deepEqual(calcularRanking([]), []);
  });
});
