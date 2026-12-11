import test from 'node:test';
import assert from 'node:assert/strict';

import { siglaDoCanal } from '../src/pages/produtos/canalLoja.js';

test('cada canal da planilha vira a sua sigla', () => {
  assert.equal(siglaDoCanal('Loja').sigla, 'LJ');
  assert.equal(siglaDoCanal('VD').sigla, 'VD');
  assert.equal(siglaDoCanal('Híbrida').sigla, 'HB');
});

test('maiúscula, acento e espaço não mudam o canal', () => {
  assert.equal(siglaDoCanal(' LOJA ').sigla, 'LJ');
  assert.equal(siglaDoCanal('vd').sigla, 'VD');
  assert.equal(siglaDoCanal('HIBRIDA').sigla, 'HB');
});

test('canal vazio ou desconhecido não vira sigla nenhuma', () => {
  for (const canal of [null, undefined, '', '   ', 'Franquia', 'constructor']) {
    assert.equal(siglaDoCanal(canal), null, String(canal));
  }
});
