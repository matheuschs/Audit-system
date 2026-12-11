import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mesmaCaixa, proximoNome } from '../src/utils/setores.js';

test('a próxima caixa soma 1 ao número do nome, mantendo o resto', () => {
  assert.equal(proximoNome('5'), '6');
  assert.equal(proximoNome('297'), '298');
  assert.equal(proximoNome('CX-7'), 'CX-8');
  assert.equal(proximoNome('A12'), 'A13');
  assert.equal(proximoNome('Caixa 9'), 'Caixa 10');
  assert.equal(proximoNome('99'), '100');
});

test('o número não precisa estar no fim do nome', () => {
  assert.equal(proximoNome('estoque fechado 188'), 'estoque fechado 189');
  assert.equal(proximoNome('estoque interno 188'), 'estoque interno 189');
  assert.equal(proximoNome('Caixa 12 azul'), 'Caixa 13 azul');
  assert.equal(proximoNome('7 - estoque'), '8 - estoque');
});

test('com mais de um número aumenta o último; zeros à esquerda são mantidos', () => {
  assert.equal(proximoNome('L2 C5'), 'L2 C6');
  assert.equal(proximoNome('CX-009'), 'CX-010');
  assert.equal(proximoNome('CX-099'), 'CX-100');
  assert.equal(proximoNome('12345678901234567890'), '12345678901234567891');
});

test('sem número no nome não há próxima caixa automática', () => {
  assert.equal(proximoNome('Azul'), null);
  assert.equal(proximoNome('  '), null);
  assert.equal(proximoNome(undefined), null);
});

test('termina em letra depois de número: avança a letra, não o número', () => {
  assert.equal(proximoNome('1A'), '1B');
  assert.equal(proximoNome('1B'), '1C');
  assert.equal(proximoNome('1c'), '1d');
  assert.equal(proximoNome('Corredor 3c'), 'Corredor 3d');
  assert.equal(proximoNome('Rack 2 - B'), 'Rack 2 - C');
  assert.equal(proximoNome('12 a'), '12 b');
  assert.equal(proximoNome('CX-9 Y'), 'CX-9 Z');
});

test('depois do Z não há sugestão de letra', () => {
  assert.equal(proximoNome('1Z'), null);
  assert.equal(proximoNome('Corredor 3z'), null);
});

test('letra sem número antes, ou palavra no fim, segue a regra do número', () => {
  assert.equal(proximoNome('Estoque A'), null);
  assert.equal(proximoNome('B'), null);
  assert.equal(proximoNome('Caixa 12 azul'), 'Caixa 13 azul');
  assert.equal(proximoNome('7 - estoque'), '8 - estoque');
});

test('mesma caixa ignora maiúsculas, acentos e espaços repetidos', () => {
  assert.equal(mesmaCaixa('Estoque  Fechado 189', 'estoque fechado 189'), true);
  assert.equal(mesmaCaixa('Prateleira ÚNICA 1', 'prateleira unica 1'), true);
  assert.equal(mesmaCaixa('estoque fechado 189', 'estoque interno 189'), false);
});
