import { test } from 'node:test';
import assert from 'node:assert/strict';
import { montarCsv } from '../../src/services/relatorios/exportadores/csv.js';

test('CSV neutraliza texto que a planilha leria como fórmula', () => {
  const csv = montarCsv(['d'], [['=HYPERLINK("http://x","y")'], ['+cmd|calc'], ['@SUM(1)'], ['-2+3'], ['\tx']]);
  const linhas = csv.split('\r\n').slice(1);
  for (const l of linhas) assert.match(l, /^"?'/, l);
});

test('CSV preserva números e texto comum', () => {
  const csv = montarCsv(['a', 'b', 'c', 'd'], [[-5, '-12,5', 'Arroz', null]]);
  assert.equal(csv.split('\r\n')[1], '-5;-12,5;Arroz;');
});

test('CSV grava instante (Date) em ISO 8601, não em Date.toString()', () => {
  const instante = new Date('2026-12-07T11:13:38.000Z');
  const csv = montarCsv(['a', 'b'], [[instante, new Date('invalida')]]);
  assert.equal(csv.split('\r\n')[1], '2026-12-07T11:13:38.000Z;');
});
