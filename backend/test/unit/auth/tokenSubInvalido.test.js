import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

import env from '../../../src/config/env.js';
import { NaoAutenticadoError } from '../../../src/errors/AppError.js';
import { gerarAccessToken, verificarAccessToken } from '../../../src/services/auth/tokenService.js';

const assinar = (payload) => jwt.sign(payload, env.JWT_SECRET, { expiresIn: '5m', issuer: 'stocklens', audience: 'api' });

describe('verificarAccessToken: `sub` precisa ser um id', () => {
  it('aceita o token que o próprio sistema emite', () => {
    const token = gerarAccessToken({
      usuario: { id: 12, nome: 'A', email: 'a@x.local' }, permissoes: [], vinculos: [], familiaId: 'f',
    });
    assert.equal(verificarAccessToken(token).sub, '12');
  });

  for (const sub of ['abc', '', '1.5', '-3', '0', '99999999999999999999999', 7, null, undefined]) {
    it(`recusa com 401 o sub ${JSON.stringify(sub)} (viraria 500 no banco)`, () => {
      const token = assinar({ sub, perms: [], escopos: [] });
      assert.throws(() => verificarAccessToken(token), NaoAutenticadoError);
    });
  }
});
