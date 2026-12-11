import { test } from 'node:test';
import assert from 'node:assert/strict';
import validacao from '../../../src/services/importacao/validacaoService.js';
import { skuCodeDoEan } from '../../../src/utils/codigoBarras.js';

const mapa = { Codigo: 'codigo_produto', Qtd: 'quantidade' };
const linha = (codigo, prefixosEan) => validacao.validarLinha({
  campos: [codigo, '3'], cabecalho: ['Codigo', 'Qtd'], mapa, numero: 1, prefixosEan,
}).item;

test('SKU code: os 5 dígitos de referência antes do verificador', () => {
  assert.equal(skuCodeDoEan('7891033878901'), '87890');
  assert.equal(skuCodeDoEan('7890010000014'), '1');
  assert.equal(skuCodeDoEan('0054402510797'), '51079');
  assert.equal(skuCodeDoEan('0033000001104'), '110');
  assert.equal(skuCodeDoEan('7891033878900'), null); // verificador errado
});

test('importação do saldo: EAN na coluna do código vira SKU code, EAN fica no código de barras', () => {
  const item = linha('07891033878901');
  assert.equal(item.codigo_produto, '87890');
  assert.equal(item.codigo_barras, '7891033878901');
});

test('o prefixo cadastrado na loja vale antes da regra padrão', () => {
  assert.equal(linha('7891033878901', ['78910338']).codigo_produto, '7890');
});

test('SKU curta continua sendo a chave e também é o código de barras', () => {
  const item = linha('12345');
  assert.equal(item.codigo_produto, '12345');
  assert.equal(item.codigo_barras, '12345');
});

test('número que não é EAN-13 na coluna do código vira código de barras, sem SKU code e sem aviso', () => {
  for (const codigo of ['10000096', '10000557', '1', '10', '033000000015', '17898625791621']) {
    const r = validacao.validarLinha({
      campos: [codigo, '3'], cabecalho: ['Codigo', 'Qtd'], mapa, numero: 1,
    });
    assert.equal(r.item.codigo_produto, codigo, 'a chave interna não muda');
    assert.equal(r.item.codigo_barras, codigo, 'o número também é o código de barras');
    assert.equal(r.ocorrencias.filter((o) => o.erro_codigo === 'EAN_INVALIDO').length, 0,
      'é o esperado do arquivo do ERP: sem aviso de EAN');
  }
});

test('código com letra ou tudo zero não vira código de barras', () => {
  assert.equal(linha('AB123').codigo_barras, null);
  assert.equal(linha('00000000000000').codigo_barras, null);
});

test('código de barras fora do padrão é importado, sem SKU code', () => {
  const mapaEan = { Codigo: 'codigo_produto', EAN: 'codigo_barras', Qtd: 'quantidade' };
  const l = (codigo, ean) => validacao.validarLinha({
    campos: [codigo, ean, '3'], cabecalho: ['Codigo', 'EAN', 'Qtd'], mapa: mapaEan, numero: 1,
  });
  // 13 dígitos com verificador errado: entra como código de barras, a SKU é a da planilha
  const errado = l('555123', '7891033878900');
  assert.equal(errado.item.codigo_produto, '555123');
  assert.equal(errado.item.codigo_barras, '7891033878900');
  assert.ok(errado.ocorrencias.some((o) => o.severidade === 'AVISO'));
  // comprimento estranho (10 dígitos)
  assert.equal(l('555124', '1234567890').item.codigo_barras, '1234567890');
  // texto não é código de barras
  assert.equal(l('555125', 'ABC').item.codigo_barras, null);
});

test('código de barras fora do padrão é importado, sem SKU code', () => {
  const mapaEan = { Codigo: 'codigo_produto', EAN: 'codigo_barras', Qtd: 'quantidade' };
  const l = (codigo, ean) => validacao.validarLinha({
    campos: [codigo, ean, '3'], cabecalho: ['Codigo', 'EAN', 'Qtd'], mapa: mapaEan, numero: 1,
  });
  // 13 dígitos com verificador errado: entra como código de barras, a SKU é a da planilha
  const errado = l('555123', '7891033878900');
  assert.equal(errado.item.codigo_produto, '555123');
  assert.equal(errado.item.codigo_barras, '7891033878900');
  assert.ok(errado.ocorrencias.some((o) => o.severidade === 'AVISO'));
  // comprimento estranho (10 dígitos)
  assert.equal(l('555124', '1234567890').item.codigo_barras, '1234567890');
  // texto não é código de barras
  assert.equal(l('555125', 'ABC').item.codigo_barras, null);
});
