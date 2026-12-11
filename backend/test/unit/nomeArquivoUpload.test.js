import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOME_ARQUIVO_MAX, limitarNomeDoArquivo } from '../../src/middlewares/upload.js';

test('nome de arquivo acima do teto é cortado e mantém a extensão', () => {
  const longo = `${'a'.repeat(300)}.xlsx`;
  const cortado = limitarNomeDoArquivo(longo);
  assert.equal(cortado.length, NOME_ARQUIVO_MAX);
  assert.match(cortado, /\.xlsx$/);
});

test('nome dentro do teto, sem extensão ou vazio fica como está', () => {
  assert.equal(limitarNomeDoArquivo('saldo.csv'), 'saldo.csv');
  assert.equal(limitarNomeDoArquivo('a'.repeat(NOME_ARQUIVO_MAX)), 'a'.repeat(NOME_ARQUIVO_MAX));
  assert.equal(limitarNomeDoArquivo('b'.repeat(300)).length, NOME_ARQUIVO_MAX);
  assert.equal(limitarNomeDoArquivo(''), '');
});

test('corte na fronteira de um emoji não deixa surrogate solto', () => {
  // 194 letras + 3 emojis + extensão: o corte por unidade UTF-16 caía no meio do par.
  const nome = `${'a'.repeat(194)}😀😀😀.xlsx`;
  const cortado = limitarNomeDoArquivo(nome);
  assert.ok(cortado.isWellFormed(), 'sem surrogate solto');
  assert.equal(Array.from(cortado).length, NOME_ARQUIVO_MAX);
  assert.match(cortado, /\.xlsx$/);
  assert.equal(cortado, cortado.normalize('NFC'));
  // O Postgres recusa o par quebrado: a string tem de sobreviver a uma ida e volta em UTF-8.
  assert.equal(Buffer.from(cortado, 'utf8').toString('utf8'), cortado);
});

test('nome NFD (macOS) é contado e devolvido sempre normalizado em NFC', () => {
  // "é" decomposto = 2 pontos reais, 1 em NFC: 150 × "é" NFD = 300 pontos reais, 150 em NFC.
  const nfd = `${'é'.repeat(150)}.xlsx`;
  const r = limitarNomeDoArquivo(nfd);
  assert.equal(r, r.normalize('NFC'));
  assert.ok(Array.from(r).length <= NOME_ARQUIVO_MAX);
  // 190 NFC + o resto: antes passava sem corte e voltava NFD com 380+ pontos.
  const longo = limitarNomeDoArquivo(`${'é'.repeat(190)}${'a'.repeat(5)}.xlsx`);
  assert.equal(longo, longo.normalize('NFC'));
  assert.ok(Array.from(longo).length <= NOME_ARQUIVO_MAX);
});
