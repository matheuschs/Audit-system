import test from 'node:test';
import assert from 'node:assert/strict';

import { classificarRefresh, recuoRefreshMs, statusEncerraSessao } from '../src/services/politicaDeRefresh.js';

test('só 401 e 403 do refresh encerram a sessão', () => {
  assert.equal(statusEncerraSessao(401), true);
  assert.equal(statusEncerraSessao(403), true);
  for (const s of [0, 408, 429, 500, 502, 503, 504]) assert.equal(statusEncerraSessao(s), false, `status ${s}`);
});

test('classificarRefresh: 2xx ok, 401/403 inválida, o resto transitória', () => {
  assert.equal(classificarRefresh({ status: 200 }), 'ok');
  assert.equal(classificarRefresh({ status: 401 }), 'invalida');
  assert.equal(classificarRefresh({ status: 403 }), 'invalida');
  assert.equal(classificarRefresh({ status: 503 }), 'transitoria');
  assert.equal(classificarRefresh({ status: 429 }), 'transitoria');
  assert.equal(classificarRefresh({ status: 0 }), 'transitoria');
});

test('o recuo dobra a cada falha e tem teto', () => {
  assert.equal(recuoRefreshMs(1), 2_000);
  assert.equal(recuoRefreshMs(2), 4_000);
  assert.equal(recuoRefreshMs(3), 8_000);
  assert.equal(recuoRefreshMs(20), 60_000);
});
