import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import guards from '../../../src/services/auditoria/guards.js';

/**
 * RN-14 — encerramento da contagem.
 *
 * A guarda devolve a lista COMPLETA do que falta, e não a primeira pendência.
 * Não é preciosismo: é uma equipe parada na loja descobrindo um impedimento
 * por vez, com o gestor clicando "encerrar" de novo a cada descoberta.
 */

const contagemAberta = { id: '1', numero: 1, status: 'ABERTA' };
const auditoriaSimples = { id: '1', numero: 'AUD-2026-000001', usa_areas: false };

const codigos = (lista) => lista.map((p) => p.codigo);

describe('podeFinalizarContagem — caminho livre', () => {
  it('libera quando não há fila, pendência nem área aberta', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: auditoriaSimples,
      contagem: contagemAberta,
      areas: [{ codigo: 'GERAL', status: 'PENDENTE' }],
      pendenciasLeitura: 0,
      scansNaoSincronizados: 0,
    });

    // Sem `usa_areas`, o status da área GERAL não bloqueia: tudo cai nela.
    assert.deepEqual(pendencias, []);
  });
});

describe('podeFinalizarContagem — o que bloqueia', () => {
  it('bloqueia com leitura ainda na fila do dispositivo', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: auditoriaSimples,
      contagem: contagemAberta,
      areas: [],
      pendenciasLeitura: 0,
      scansNaoSincronizados: 7,
    });

    assert.deepEqual(codigos(pendencias), ['SYNC_PENDENTE']);
    assert.equal(pendencias[0].detalhes.total, 7);
    assert.match(pendencias[0].mensagem, /7 leitura/);
  });

  it('bloqueia com código não reconhecido sem tratativa', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: auditoriaSimples,
      contagem: contagemAberta,
      areas: [],
      pendenciasLeitura: 3,
      scansNaoSincronizados: 0,
    });

    assert.deepEqual(codigos(pendencias), ['LEITURAS_NAO_RESOLVIDAS']);
  });

  it('não bloqueia por pendência quando o parâmetro permite', () => {
    // `contagem.bloquear_finalizacao_com_pendencias = false` é decisão de
    // configuração, não do código: a regra continua existindo, desligada.
    const pendencias = guards.podeFinalizarContagem({
      auditoria: auditoriaSimples,
      contagem: contagemAberta,
      areas: [],
      pendenciasLeitura: 3,
      bloquearComPendencias: false,
    });

    assert.deepEqual(pendencias, []);
  });

  it('bloqueia com área não concluída quando a auditoria usa áreas', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: { ...auditoriaSimples, usa_areas: true },
      contagem: contagemAberta,
      areas: [
        { codigo: 'DEPOSITO', status: 'CONCLUIDA' },
        { codigo: 'VITRINE', status: 'EM_CONTAGEM' },
      ],
      pendenciasLeitura: 0,
    });

    assert.deepEqual(codigos(pendencias), ['AREAS_PENDENTES']);
    assert.deepEqual(pendencias[0].detalhes.areas, ['VITRINE']);
  });

  it('acumula TODAS as pendências numa resposta só', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: { ...auditoriaSimples, usa_areas: true },
      contagem: contagemAberta,
      areas: [{ codigo: 'VITRINE', status: 'PENDENTE' }],
      pendenciasLeitura: 2,
      scansNaoSincronizados: 5,
    });

    assert.deepEqual(
      codigos(pendencias).sort(),
      ['AREAS_PENDENTES', 'LEITURAS_NAO_RESOLVIDAS', 'SYNC_PENDENTE'],
    );
  });

  it('avisa quando nem existe contagem, sem seguir avaliando', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: auditoriaSimples,
      contagem: null,
      areas: [],
      pendenciasLeitura: 99,
    });

    assert.deepEqual(codigos(pendencias), ['SEM_CONTAGEM']);
  });

  it('acusa contagem já encerrada', () => {
    const pendencias = guards.podeFinalizarContagem({
      auditoria: auditoriaSimples,
      contagem: { ...contagemAberta, status: 'FINALIZADA' },
      areas: [],
      pendenciasLeitura: 0,
    });

    assert.ok(codigos(pendencias).includes('CONTAGEM_JA_FINALIZADA'));
  });
});
