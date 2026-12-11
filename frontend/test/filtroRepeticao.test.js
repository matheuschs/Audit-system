import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarFiltroRepeticao } from '../src/utils/filtroRepeticao.js';

test('produto parado no quadro conta uma vez só, por mais tempo que fique', () => {
  const filtro = criarFiltroRepeticao({ ausenciaMs: 1000 });
  const contadas = [];
  // detecção a cada 260 ms por 10 s (intervalo do motor próprio)
  for (let t = 0; t <= 10_000; t += 260) if (filtro.deveContar('7891010249632', t)) contadas.push(t);
  assert.deepEqual(contadas, [0]);
});

test('o mesmo código conta de novo depois de sair do quadro por 1 s', () => {
  const filtro = criarFiltroRepeticao({ ausenciaMs: 1000 });
  assert.equal(filtro.deveContar('A', 0), true);
  assert.equal(filtro.deveContar('A', 260), false);
  // sumiu do quadro em 260 e voltou em 1400 (1140 ms fora)
  assert.equal(filtro.deveContar('A', 1400), true);
});

test('saída curta do quadro (menos de 1 s) não conta outra vez', () => {
  const filtro = criarFiltroRepeticao({ ausenciaMs: 1000 });
  filtro.deveContar('A', 0);
  assert.equal(filtro.deveContar('A', 700), false);
});

test('códigos diferentes não se bloqueiam', () => {
  const filtro = criarFiltroRepeticao({ ausenciaMs: 1000 });
  assert.equal(filtro.deveContar('A', 0), true);
  assert.equal(filtro.deveContar('B', 100), true);
  assert.equal(filtro.deveContar(' B ', 200), false);
});

test('código vazio nunca conta', () => {
  const filtro = criarFiltroRepeticao();
  assert.equal(filtro.deveContar('', 0), false);
  assert.equal(filtro.deveContar(null, 0), false);
});
