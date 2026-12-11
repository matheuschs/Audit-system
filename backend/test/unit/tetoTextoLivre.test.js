import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { motivoSchema, criarAuditoriaSchema } from '../../src/validators/auditoria.schema.js';
import {
  descartarLeituraRecusadaSchema, estornoSchema, pausarContagemSchema,
} from '../../src/validators/contagem.schema.js';

const no_teto = 'a'.repeat(2000);
const acima = 'a'.repeat(2001);

describe('teto de 2000 caracteres nos textos livres (L3-06)', () => {
  it('motivo de cancelar/reabrir: 2000 passa, 2001 não', () => {
    assert.equal(motivoSchema.safeParse({ motivo: no_teto }).success, true);
    const r = motivoSchema.safeParse({ motivo: acima });
    assert.equal(r.success, false);
    assert.match(r.error.issues[0].message, /2000/);
  });

  it('motivo do descarte de leitura recusada, do estorno e observação da pausa', () => {
    assert.equal(descartarLeituraRecusadaSchema.safeParse({ motivo: acima }).success, false);
    assert.equal(descartarLeituraRecusadaSchema.safeParse({ motivo: no_teto }).success, true);
    assert.equal(estornoSchema.safeParse({ scan_id: '1', motivo: acima }).success, false);
    assert.equal(pausarContagemSchema.safeParse({ observacao: acima }).success, false);
  });

  it('descrição e observações da auditoria', () => {
    assert.ok(criarAuditoriaSchema, 'schema de criação exportado');
    const base = { loja_id: '1', data_prevista: '2026-12-10' };
    assert.equal(criarAuditoriaSchema.safeParse({ ...base, descricao: acima }).success, false);
    assert.equal(criarAuditoriaSchema.safeParse({ ...base, observacoes: acima }).success, false);
    assert.equal(criarAuditoriaSchema.safeParse({ ...base, observacoes: no_teto }).success, true);
  });
});
