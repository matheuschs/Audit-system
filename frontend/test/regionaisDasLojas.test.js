import { test } from 'node:test';
import assert from 'node:assert/strict';

import { regionaisDasLojas } from '../src/pages/naoConformidades/regionaisDasLojas.js';

test('regionais do filtro vêm das lojas recebidas: únicas, sem vazias, ordenadas', () => {
  const lojas = [
    { loja: { regional: 'Sul' } },
    { loja: { regional: 'Norte' } },
    { loja: { regional: 'Sul' } },
    { loja: { regional: null } },
    { loja: {} },
    {},
  ];
  assert.deepEqual(regionaisDasLojas(lojas), [{ nome: 'Norte' }, { nome: 'Sul' }]);
  assert.deepEqual(regionaisDasLojas(undefined), []);
});
