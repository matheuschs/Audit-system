import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tonsDe, somLigado, alternarSom, aoMudarSom } from '../src/services/som.js';

test('o bipe de erro é diferente do de acerto: mais grave e em dois tempos', () => {
  const acerto = tonsDe('acerto');
  const erro = tonsDe('erro');
  assert.equal(acerto.length, 1);
  assert.equal(erro.length, 2);
  assert.ok(Math.max(...erro.map((t) => t.freq)) < Math.min(...acerto.map((t) => t.freq)));
  assert.ok(erro[1].inicio > erro[0].inicio);
});

test('todo tom tem volume e duração positivos (nada mudo ou infinito)', () => {
  for (const tipo of ['acerto', 'erro']) {
    for (const t of tonsDe(tipo)) {
      assert.ok(t.freq > 0 && t.dur > 0 && t.vol > 0 && t.vol < 0.5, `${tipo}: ${JSON.stringify(t)}`);
    }
  }
});

test('o som vem ligado e o botão alterna, avisando quem escuta', () => {
  // Fora do navegador não há localStorage: cai no padrão (ligado) e na memória.
  assert.equal(somLigado(), true);
  const avisos = [];
  const parar = aoMudarSom((v) => avisos.push(v));
  assert.equal(alternarSom(), false);
  assert.equal(alternarSom(), true);
  parar();
  alternarSom();
  assert.deepEqual(avisos, [false, true]);
});
