import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarDestinos } from '../src/pages/divergencias/recontagemDestinos.js';

// `abrirModal` é importado pelo módulo: só `montarDestinos` é puro. O DOM não existe aqui,
// então o import dinâmico abaixo só roda se o módulo carregar sem DOM.
const semSetor = [{ produto_id: '1' }, { produto_id: '2' }];
const todos = [{ area_id: 'a' }, { area_id: 'b' }];

test('todos os setores escolhidos: nenhum destino (vai a todos)', () => {
  assert.equal(montarDestinos(semSetor, ['a', 'b'], todos), undefined);
});
test('sem produto sem setor: nenhum destino', () => {
  assert.equal(montarDestinos([], ['a'], todos), undefined);
});
test('setor escolhido vale para cada produto sem setor', () => {
  assert.deepEqual(montarDestinos(semSetor, ['b'], todos), [
    { produto_id: '1', area_ids: ['b'] }, { produto_id: '2', area_ids: ['b'] },
  ]);
});
