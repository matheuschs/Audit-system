import test from 'node:test';
import assert from 'node:assert/strict';

import {
  digitoVerificador, eanDaSku, prefixosDoTexto, prefixosIguais, skuDoEan,
} from '../src/utils/prefixosEan.js';

/**
 * Espelho de `backend/test/unit/prefixosEan.test.js`: o aparelho e o servidor
 * precisam concordar sobre o mesmo bip. Os mesmos casos, os mesmos resultados.
 */

function comDigito(corpo) {
  const soma = [...corpo].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return `${corpo}${(10 - (soma % 10)) % 10}`;
}

const PREFIXO = '7891033';

test('extrai a SKU do exemplo real 7891033 | 51146 | 4', () => {
  assert.equal(skuDoEan('7891033511464', [PREFIXO]), '51146');
});

test('descarta os zeros à esquerda e devolve texto, nunca número', () => {
  const sku = skuDoEan(comDigito(`${PREFIXO}02038`), [PREFIXO]);
  assert.equal(sku, '2038');
  assert.equal(typeof sku, 'string');
});

test('sem prefixo, ou com outro fabricante, não há SKU (a trava)', () => {
  assert.equal(skuDoEan('7891033511464', []), null);
  assert.equal(skuDoEan(comDigito('789800051146'), [PREFIXO]), null);
});

test('dígito verificador errado, tamanho errado e referência zerada não viram SKU', () => {
  assert.equal(skuDoEan('7891033511465', [PREFIXO]), null);
  assert.equal(skuDoEan('789103351146', [PREFIXO]), null);
  assert.equal(skuDoEan(comDigito(`${PREFIXO}00000`), [PREFIXO]), null);
});

test('EAN gerado pelo prefixo: igual ao servidor e inverso da leitura', () => {
  assert.equal(eanDaSku('51146', PREFIXO), '7891033511464');
  assert.equal(eanDaSku('1302', PREFIXO), comDigito(`${PREFIXO}01302`));
  assert.equal(digitoVerificador('789103351146'), '4');
  assert.equal(skuDoEan(eanDaSku('2038', PREFIXO), [PREFIXO]), '2038');
  assert.equal(eanDaSku('123456', PREFIXO), null);
  assert.equal(eanDaSku('ABC12', PREFIXO), null);
  assert.equal(eanDaSku('51146', undefined), null);
});

test('texto digitado vira lista sem repetidos', () => {
  assert.deepEqual(prefixosDoTexto('7891033, 7898000;7891033  7899999'), ['7891033', '7898000', '7899999']);
  assert.deepEqual(prefixosDoTexto(''), []);
  assert.equal(prefixosIguais(['7898000', '7891033'], ['7891033', '7898000']), true);
  assert.equal(prefixosIguais(['7891033'], []), false);
});
