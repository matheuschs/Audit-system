import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ajusteQuantidadeSchema } from '../../src/validators/resultado.schema.js';

describe('ajusteQuantidadeSchema: quantidade não é coagida de valor vazio', () => {
  it('recusa null, vazio, lista e booleano em vez de gravar 0 ou 1', () => {
    for (const quantidade of [null, '', '   ', [], false, true, {}, 'abc', Number.NaN]) {
      assert.equal(ajusteQuantidadeSchema.safeParse({ quantidade }).success, false, JSON.stringify(quantidade));
    }
  });

  it('aceita número e texto numérico, inclusive zero', () => {
    assert.equal(ajusteQuantidadeSchema.parse({ quantidade: 0 }).quantidade, 0);
    assert.equal(ajusteQuantidadeSchema.parse({ quantidade: '12.5' }).quantidade, 12.5);
    assert.equal(ajusteQuantidadeSchema.parse({ quantidade: 7 }).quantidade, 7);
  });

  it('o mesmo vale para a quantidade por setor', () => {
    assert.equal(ajusteQuantidadeSchema.safeParse({ setores: [{ area_id: '1', quantidade: null }] }).success, false);
    assert.equal(ajusteQuantidadeSchema.safeParse({ setores: [{ area_id: '1', quantidade: '3' }] }).success, true);
  });
});
