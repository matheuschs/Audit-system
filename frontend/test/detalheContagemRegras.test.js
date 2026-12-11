import { test } from 'node:test';
import assert from 'node:assert/strict';

import { temContagemAtiva } from '../src/pages/auditorias/detalheContagemRegras.js';

test('só consulta progresso/auditores da contagem enquanto ela está aberta', () => {
  assert.equal(temContagemAtiva('EM_CONTAGEM'), true);
  assert.equal(temContagemAtiva('EM_RECONTAGEM'), true);
  for (const s of ['RASCUNHO', 'AGENDADA', 'PREPARANDO', 'CONTAGEM_FINALIZADA', 'EM_ANALISE', 'FINALIZADA', 'CANCELADA']) {
    assert.equal(temContagemAtiva(s), false, s);
  }
});
