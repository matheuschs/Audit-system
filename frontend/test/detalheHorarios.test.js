import { test } from 'node:test';
import assert from 'node:assert/strict';

import { duracao } from '../src/pages/auditorias/detalheHorarios.js';

test('duração entre dois horários reais', () => {
  assert.equal(duracao('2026-11-04T13:00:00Z', '2026-11-04T13:12:00Z'), '12 min');
  assert.equal(duracao('2026-11-04T13:00:00Z', '2026-11-04T14:05:00Z'), '1 h 05 min');
});

test('sem início ou sem término não há duração', () => {
  assert.equal(duracao(null, '2026-11-04T13:12:00Z'), null);
  assert.equal(duracao('2026-11-04T13:00:00Z', null), null);
});
