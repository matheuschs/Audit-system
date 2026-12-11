import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  digitoVerificador, eanDaSku, lerPrefixos, skuDoEan,
} from '../../src/utils/prefixosEan.js';
import {
  codigosParaConsulta, resolverLeituras, variantesDeCodigo,
} from '../../src/services/contagem/resolvedorCodigo.js';

/** EAN-13 válido a partir do corpo de 12 dígitos (GS1, pesos 1 e 3 da esquerda). */
function comDigito(corpo) {
  const soma = [...corpo].reduce((acc, d, i) => acc + Number(d) * (i % 2 === 0 ? 1 : 3), 0);
  return `${corpo}${(10 - (soma % 10)) % 10}`;
}

const PREFIXO = '7891033';

describe('SKU embutida no EAN-13 (prefixo da loja)', () => {
  it('extrai a SKU do exemplo real: 7891033 | 51146 | 4', () => {
    assert.equal(skuDoEan('7891033511464', [PREFIXO]), '51146');
  });

  it('descarta os zeros à esquerda da referência (SKU menor)', () => {
    assert.equal(skuDoEan(comDigito(`${PREFIXO}02038`), [PREFIXO]), '2038');
    assert.equal(skuDoEan(comDigito(`${PREFIXO}00007`), [PREFIXO]), '7');
  });

  it('sem prefixo cadastrado a regra fica desligada', () => {
    assert.equal(skuDoEan('7891033511464', []), null);
    assert.equal(skuDoEan('7891033511464'), null);
  });

  it('EAN de outro fabricante NÃO vira SKU (a trava do prefixo)', () => {
    assert.equal(skuDoEan(comDigito('789800051146'.padEnd(12, '0').slice(0, 12)), [PREFIXO]), null);
    assert.equal(skuDoEan(comDigito('560123451146'), [PREFIXO]), null);
  });

  it('exige 13 dígitos e dígito verificador correto', () => {
    assert.equal(skuDoEan('7891033511465', [PREFIXO]), null); // dígito errado
    assert.equal(skuDoEan('789103351146', [PREFIXO]), null); // 12 dígitos
    assert.equal(skuDoEan('07891033511464', [PREFIXO]), null); // 14 dígitos
    assert.equal(skuDoEan('78910335114AB', [PREFIXO]), null);
  });

  it('referência toda zerada não vira SKU', () => {
    assert.equal(skuDoEan(comDigito(`${PREFIXO}00000`), [PREFIXO]), null);
  });

  it('com vários prefixos, o mais longo vence e prefixo de tamanho diferente muda o campo', () => {
    // prefixo de 8 dígitos → referência de 4 dígitos
    assert.equal(skuDoEan(comDigito('789103309999'), ['7891033', '78910330']), '9999');
    assert.equal(skuDoEan(comDigito('789103309999'), ['7891033']), '09999'.replace(/^0+/, ''));
  });
});

describe('leitura dos prefixos digitados', () => {
  it('aceita separadores comuns e remove repetidos', () => {
    const r = lerPrefixos('7891033, 7898000;7891033  7899999');
    assert.deepEqual(r.prefixos, ['7891033', '7898000', '7899999']);
    assert.deepEqual(r.erros, []);
  });

  it('vazio limpa a lista sem erro', () => {
    assert.deepEqual(lerPrefixos('').prefixos, []);
    assert.deepEqual(lerPrefixos('   ').erros, []);
  });

  it('recusa o que não é prefixo', () => {
    assert.ok(lerPrefixos('78A1033').erros[0].includes('78A1033'));
    assert.ok(lerPrefixos('123').erros.length === 1); // curto demais
    assert.ok(lerPrefixos('12345678901').erros.length === 1); // longo demais
  });

  it('limita a quantidade por loja', () => {
    const muitos = Array.from({ length: 11 }, (_, i) => `78910${String(i).padStart(2, '0')}`).join(',');
    assert.ok(lerPrefixos(muitos).erros.some((e) => e.includes('No máximo')));
  });
});

describe('resolvedor de código com prefixo', () => {
  it('a SKU embutida entra POR ÚLTIMO nas variantes (o código exato sempre vence)', () => {
    const v = variantesDeCodigo('7891033511464', [PREFIXO]);
    assert.equal(v[0], '7891033511464');
    assert.equal(v.at(-1), '51146');
  });

  it('sem prefixo as variantes não mudam', () => {
    assert.ok(!variantesDeCodigo('7891033511464').includes('51146'));
  });

  it('resolve a leitura pela SKU, e a leitura sem match continua pendência (nunca descartada)', () => {
    const mapa = new Map([['51146', { produto_id: '9', fator_conversao: 1 }]]);
    const leituras = [
      { client_uuid: 'a', codigo_lido: '7891033511464' },
      { client_uuid: 'b', codigo_lido: comDigito('789800051146') }, // outro fabricante
    ];
    const [a, b] = resolverLeituras(leituras, mapa, [PREFIXO]);
    assert.equal(a.status, 'APLICADO');
    assert.equal(a.produto_id, '9');
    assert.equal(b.status, 'PRODUTO_NAO_ENCONTRADO');
    assert.equal(b.produto_id, null);
  });

  it('EAN cadastrado vence a regra do prefixo', () => {
    const mapa = new Map([
      ['7891033511464', { produto_id: '1', fator_conversao: 12 }],
      ['51146', { produto_id: '2', fator_conversao: 1 }],
    ]);
    const [r] = resolverLeituras([{ client_uuid: 'x', codigo_lido: '7891033511464' }], mapa, [PREFIXO]);
    assert.equal(r.produto_id, '1');
    assert.equal(r.fator_conversao, 12);
  });

  it('codigosParaConsulta inclui a SKU derivada para a consulta em lote', () => {
    const codigos = codigosParaConsulta([{ codigo_lido: '7891033511464' }], [PREFIXO]);
    assert.ok(codigos.includes('51146'));
  });

  it('os 13 dígitos são conferidos em toda entrada: bipador, teclado e câmera', () => {
    const mapa = new Map([['51146', { produto_id: '9', fator_conversao: 1 }]]);
    const sujo = '7891033511465'; // dígito errado
    const leituras = ['SCANNER', 'MANUAL', 'CAMERA'].map((tipo_entrada, i) => (
      { client_uuid: String(i), codigo_lido: sujo, tipo_entrada }));
    for (const r of resolverLeituras(leituras, mapa, [PREFIXO])) {
      assert.equal(r.status, 'PRODUTO_NAO_ENCONTRADO');
    }
    assert.ok(!codigosParaConsulta([{ codigo_lido: sujo, tipo_entrada: 'SCANNER' }], [PREFIXO]).includes('51146'));
  });
});

describe('EAN gerado pelo prefixo (eanDaSku)', () => {
  it('prefixo + SKU com zeros + dígito calculado', () => {
    assert.equal(eanDaSku('51146', PREFIXO), '7891033511464'); // etiqueta real
    assert.equal(eanDaSku('1302', PREFIXO), comDigito(`${PREFIXO}01302`));
    assert.equal(digitoVerificador('789103351146'), '4');
  });

  it('é o inverso de skuDoEan', () => {
    for (const sku of ['7', '2038', '51146', '00099']) {
      assert.equal(skuDoEan(eanDaSku(sku, PREFIXO), [PREFIXO]), sku.replace(/^0+/, ''));
    }
  });

  it('não gera quando não cabe ou não é número', () => {
    assert.equal(eanDaSku('123456', PREFIXO), null); // 7 + 6 > 12
    assert.equal(eanDaSku('ABC12', PREFIXO), null);
    assert.equal(eanDaSku('0', PREFIXO), null);
    assert.equal(eanDaSku('51146', ''), null);
    assert.equal(eanDaSku('51146', undefined), null);
  });
});
