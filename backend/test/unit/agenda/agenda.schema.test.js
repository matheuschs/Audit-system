import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { eventosAgendaSchema, resumoAgendaSchema } from '../../../src/validators/agenda.schema.js';
import {
  criarAuditoriaSchema,
  atualizarAuditoriaSchema,
} from '../../../src/validators/auditoria.schema.js';

describe('eventosAgendaSchema — janela de datas', () => {
  it('aceita uma janela de exatamente 93 dias', () => {
    const r = eventosAgendaSchema.safeParse({ de: '2026-09-01', ate: '2026-12-03' });
    assert.equal(r.success, true);
  });

  it('rejeita uma janela de 94 dias', () => {
    const r = eventosAgendaSchema.safeParse({ de: '2026-09-01', ate: '2026-12-04' });
    assert.equal(r.success, false);
  });

  it('rejeita ate anterior a de', () => {
    const r = eventosAgendaSchema.safeParse({ de: '2026-09-11', ate: '2026-09-10' });
    assert.equal(r.success, false);
  });

  it('exige de e ate', () => {
    assert.equal(eventosAgendaSchema.safeParse({}).success, false);
    assert.equal(eventosAgendaSchema.safeParse({ de: '2026-09-01' }).success, false);
  });

  it('rejeita situacao fora do enum', () => {
    const r = eventosAgendaSchema.safeParse({
      de: '2026-09-01', ate: '2026-09-02', situacao: 'INEXISTENTE',
    });
    assert.equal(r.success, false);
  });

  it('rejeita tipo fora do enum', () => {
    const r = eventosAgendaSchema.safeParse({
      de: '2026-09-01', ate: '2026-09-02', tipo: 'INEXISTENTE',
    });
    assert.equal(r.success, false);
  });

  it('aceita filtros válidos de loja/auditor/gestor', () => {
    const r = eventosAgendaSchema.safeParse({
      de: '2026-09-01', ate: '2026-09-02', loja_id: '5', auditor_id: '10', gestor_id: '11',
    });
    assert.equal(r.success, true);
  });
});

describe('resumoAgendaSchema — limite', () => {
  it('default é 8', () => {
    const r = resumoAgendaSchema.parse({});
    assert.equal(r.limite, 8);
  });

  it('aceita até 20', () => {
    assert.equal(resumoAgendaSchema.safeParse({ limite: 20 }).success, true);
  });

  it('rejeita acima de 20', () => {
    assert.equal(resumoAgendaSchema.safeParse({ limite: 21 }).success, false);
  });

  it('rejeita zero ou negativo', () => {
    assert.equal(resumoAgendaSchema.safeParse({ limite: 0 }).success, false);
  });
});

describe('horário previsto (HH:MM) em auditoria.schema.js', () => {
  const base = { loja_id: '1', data_prevista: '2026-09-11' };

  it('aceita HH:MM válido', () => {
    const r = criarAuditoriaSchema.safeParse({ ...base, hora_inicio_prevista: '08:00' });
    assert.equal(r.success, true);
  });

  it('rejeita hora sem zero à esquerda', () => {
    const r = criarAuditoriaSchema.safeParse({ ...base, hora_inicio_prevista: '8:00' });
    assert.equal(r.success, false);
  });

  it('rejeita hora 24:00', () => {
    const r = criarAuditoriaSchema.safeParse({ ...base, hora_inicio_prevista: '24:00' });
    assert.equal(r.success, false);
  });

  it('aceita null (limpar horário)', () => {
    const r = atualizarAuditoriaSchema.safeParse({ hora_inicio_prevista: null });
    assert.equal(r.success, true);
  });

  it('rejeita fim <= início quando as duas vêm juntas', () => {
    const r = criarAuditoriaSchema.safeParse({
      ...base, hora_inicio_prevista: '12:00', hora_fim_prevista: '12:00',
    });
    assert.equal(r.success, false);
  });

  it('aceita fim > início', () => {
    const r = criarAuditoriaSchema.safeParse({
      ...base, hora_inicio_prevista: '08:00', hora_fim_prevista: '12:00',
    });
    assert.equal(r.success, true);
  });

  it('atualizarAuditoriaSchema também rejeita fim <= início quando as duas vêm juntas', () => {
    const r = atualizarAuditoriaSchema.safeParse({
      hora_inicio_prevista: '12:00', hora_fim_prevista: '07:00',
    });
    assert.equal(r.success, false);
  });
});
