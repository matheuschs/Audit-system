import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import agendaCalculo, {
  SITUACAO,
  STATUS_NAO_INICIADA,
  STATUS_EM_ANDAMENTO,
  situacaoDaAgenda,
  compararEventos,
} from '../../../src/services/calculo/agenda.js';
import { STATUS, ehTerminal } from '../../../src/services/auditoria/statusMachine.js';

const HOJE = '2026-09-11';

describe('situacaoDaAgenda — precedência', () => {
  it('CANCELADA vence mesmo com data no passado', () => {
    assert.equal(
      situacaoDaAgenda({ status: STATUS.CANCELADA, data_prevista: '2026-01-01' }, HOJE),
      SITUACAO.CANCELADA,
    );
  });

  it('FINALIZADA (concluída) vence mesmo com data no passado', () => {
    assert.equal(
      situacaoDaAgenda({ status: STATUS.FINALIZADA, data_prevista: '2026-01-01' }, HOJE),
      SITUACAO.CONCLUIDA,
    );
  });

  for (const status of STATUS_EM_ANDAMENTO) {
    it(`${status} + data no passado → EM_ANDAMENTO (nunca atrasada)`, () => {
      assert.equal(
        situacaoDaAgenda({ status, data_prevista: '2026-01-01' }, HOJE),
        SITUACAO.EM_ANDAMENTO,
      );
    });
  }

  for (const status of STATUS_NAO_INICIADA) {
    it(`${status} com data ONTEM → ATRASADA`, () => {
      assert.equal(
        situacaoDaAgenda({ status, data_prevista: '2026-09-10' }, HOJE),
        SITUACAO.ATRASADA,
      );
    });

    it(`${status} com data HOJE → AGENDADA`, () => {
      assert.equal(
        situacaoDaAgenda({ status, data_prevista: HOJE }, HOJE),
        SITUACAO.AGENDADA,
      );
    });

    it(`${status} com data futura → AGENDADA`, () => {
      assert.equal(
        situacaoDaAgenda({ status, data_prevista: '2026-09-12' }, HOJE),
        SITUACAO.AGENDADA,
      );
    });
  }
});

describe('situacaoDaAgenda — cobertura total do enum de status', () => {
  it('NAO_INICIADA ∪ EM_ANDAMENTO ∪ terminais cobre exatamente Object.values(STATUS)', () => {
    const terminais = Object.values(STATUS).filter(ehTerminal);
    const uniao = new Set([...STATUS_NAO_INICIADA, ...STATUS_EM_ANDAMENTO, ...terminais]);
    assert.deepEqual([...uniao].sort(), Object.values(STATUS).sort());
  });

  it('nenhum status pertence a duas listas ao mesmo tempo', () => {
    const naoInicOuAndamento = STATUS_NAO_INICIADA.filter((s) => STATUS_EM_ANDAMENTO.includes(s));
    assert.deepEqual(naoInicOuAndamento, []);
  });
});

describe('compararEventos — ordenação da Agenda', () => {
  it('ordena por data_prevista primeiro', () => {
    const a = { id: 2, data_prevista: '2026-09-10', hora_inicio_prevista: null };
    const b = { id: 1, data_prevista: '2026-09-11', hora_inicio_prevista: null };
    assert.ok(compararEventos(a, b) < 0);
  });

  it('no mesmo dia, ordena por horário', () => {
    const cedo = { id: 1, data_prevista: HOJE, hora_inicio_prevista: '08:00' };
    const tarde = { id: 2, data_prevista: HOJE, hora_inicio_prevista: '14:00' };
    assert.ok(compararEventos(cedo, tarde) < 0);
  });

  it('sem horário vai por último no mesmo dia', () => {
    const comHora = { id: 1, data_prevista: HOJE, hora_inicio_prevista: '08:00' };
    const semHora = { id: 2, data_prevista: HOJE, hora_inicio_prevista: null };
    assert.ok(compararEventos(semHora, comHora) > 0);
    assert.ok(compararEventos(comHora, semHora) < 0);
  });

  it('desempata por id quando data e horário são iguais', () => {
    const a = { id: 1, data_prevista: HOJE, hora_inicio_prevista: '08:00' };
    const b = { id: 2, data_prevista: HOJE, hora_inicio_prevista: '08:00' };
    assert.ok(compararEventos(a, b) < 0);
    assert.ok(compararEventos(b, a) > 0);
  });
});

describe('export default', () => {
  it('expõe as mesmas funções/constantes do named export', () => {
    assert.equal(agendaCalculo.situacaoDaAgenda, situacaoDaAgenda);
    assert.equal(agendaCalculo.compararEventos, compararEventos);
  });
});
