import test from 'node:test';
import assert from 'node:assert/strict';

import { ehCodigoDeBarras } from '../src/utils/leituraCodigo.js';

test('aceita EAN, UPC, GTIN-14 e SKU interna', () => {
  for (const codigo of ['7891234567895', '12345670', '036000291452', '17891234567892', 'VP0-d8770a', 'S03T17901052524', 'CONF_1.2']) {
    assert.equal(ehCodigoDeBarras(codigo), true, codigo);
  }
});

test('aceita o código com espaço só nas pontas (o leitor manda Enter/espaço)', () => {
  assert.equal(ehCodigoDeBarras(' 7891234567895 '), true);
});

test('ignora conteúdo típico de QR code', () => {
  for (const codigo of [
    'https://example.com/p/123',
    'WIFI:S:loja;T:WPA;P:senha;;',
    '{"sku":"123"}',
    'Produto 123',
    '00020101021226870014br.gov.bcb.pix2565qrcodes',
    '-123',
    '',
  ]) {
    assert.equal(ehCodigoDeBarras(codigo), false, codigo);
  }
});
