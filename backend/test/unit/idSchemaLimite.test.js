import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { idSchema } from '../../src/validators/comum.schema.js';

describe('idSchema', () => {
  it('aceita ids dentro do BIGINT, como string ou número', () => {
    assert.equal(idSchema.parse('9223372036854775807'), '9223372036854775807');
    assert.equal(idSchema.parse(42), '42');
    assert.equal(idSchema.parse('0042'), '0042');
  });

  it('recusa id acima do BIGINT, que viraria 500 no banco', () => {
    assert.equal(idSchema.safeParse('9223372036854775808').success, false);
    assert.equal(idSchema.safeParse('99999999999999999999999').success, false);
    assert.equal(idSchema.safeParse(1e21).success, false);
  });

  it('recusa o que não é inteiro positivo', () => {
    for (const v of ['-1', '1.5', 'abc', '', 0, -3, 1.5]) assert.equal(idSchema.safeParse(v).success, false, String(v));
  });
});
