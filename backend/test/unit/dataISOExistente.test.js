import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { dataISOSchema } from '../../src/validators/comum.schema.js';
import { criarAuditoriaSchema } from '../../src/validators/auditoria.schema.js';

describe('dataISOSchema', () => {
  it('aceita datas que existem, inclusive 29/02 de ano bissexto', () => {
    for (const d of ['2026-12-07', '2028-02-29', '2026-01-31']) assert.equal(dataISOSchema.safeParse(d).success, true, d);
  });

  it('recusa data inexistente ou fora do formato, que viraria 500 no banco', () => {
    for (const d of ['2026-02-30', '2026-13-01', '0000-00-00', '2027-02-29', '2026-04-31', '2026-1-1', '']) {
      assert.equal(dataISOSchema.safeParse(d).success, false, d);
    }
  });

  it('o cadastro de auditoria usa a mesma regra', () => {
    const r = criarAuditoriaSchema.safeParse({ loja_id: '1', data_prevista: '2026-02-30' });
    assert.equal(r.success, false);
  });
});
