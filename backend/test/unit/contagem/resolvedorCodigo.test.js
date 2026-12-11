import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  codigosParaConsulta,
  deduplicarLote,
  normalizarCodigo,
  resolverLeituras,
  variantesDeCodigo,
} from '../../../src/services/contagem/resolvedorCodigo.js';

/**
 * RN-10 — resolução do código bipado.
 *
 * O defeito que estes testes existem para pegar não aparece como exceção:
 * aparece como estoque contado no produto errado, descoberto meses depois.
 */

const leitura = (codigo, extras = {}) => ({
  client_uuid: extras.uuid ?? `uuid-${codigo}`,
  codigo_lido: codigo,
  quantidade: extras.quantidade ?? 1,
  tipo_entrada: 'SCANNER',
  lido_em: '2026-08-25T12:00:00.000Z',
});

describe('normalizarCodigo — o que o coletor acrescenta', () => {
  it('remove o CR/LF que o leitor emite ao final', () => {
    assert.equal(normalizarCodigo('7891234567890\r\n'), '7891234567890');
  });

  it('remove espaços internos de leitores que separam blocos', () => {
    assert.equal(normalizarCodigo('789 1234 567890'), '7891234567890');
  });

  it('preserva maiúsculas e minúsculas do código de produto', () => {
    // Normalizar caixa aqui casaria dois SKUs distintos do ERP.
    assert.equal(normalizarCodigo('perf-0001'), 'perf-0001');
    assert.equal(normalizarCodigo('PERF-0001'), 'PERF-0001');
  });

  it('devolve string vazia para entrada nula', () => {
    assert.equal(normalizarCodigo(null), '');
    assert.equal(normalizarCodigo(undefined), '');
  });
});

describe('variantesDeCodigo — SKU curta digitada acha o EAN que a contém', () => {
  it('"04003" também tenta 7891033040032, mesmo sem prefixo cadastrado na loja', () => {
    const v = variantesDeCodigo('04003');
    assert.equal(v[0], '04003'); // o código digitado vence
    assert.ok(v.includes('7891033040032'));
  });

  it('sem zero à esquerda ("4003") dá o mesmo EAN', () => {
    assert.ok(variantesDeCodigo('4003').includes('7891033040032'));
  });

  it('vale também para os prefixos da loja', () => {
    assert.ok(variantesDeCodigo('1', ['0033000']).includes('0033000000015'));
  });

  it('código com letra ou com mais de 5 dígitos não gera EAN', () => {
    assert.deepEqual(variantesDeCodigo('AB123'), ['AB123']);
    assert.ok(!variantesDeCodigo('123456').some((x) => x.startsWith('7891033')));
  });
});

describe('variantesDeCodigo — UPC-A e EAN-13 são a mesma etiqueta', () => {
  it('acrescenta o zero à esquerda de um UPC-A de 12 dígitos', () => {
    // 036000291452 (UPC-A) e 0036000291452 (EAN-13) são a mesma etiqueta.
    assert.deepEqual(
      variantesDeCodigo('036000291452'),
      ['036000291452', '0036000291452'],
    );
  });

  it('remove o zero à esquerda de um EAN-13 que veio de um UPC-A', () => {
    assert.ok(variantesDeCodigo('0036000291452').includes('036000291452'));
  });

  it('não inventa variantes para código alfanumérico', () => {
    assert.deepEqual(variantesDeCodigo('PERF-0001'), ['PERF-0001']);
  });

  it('devolve lista vazia para código vazio', () => {
    assert.deepEqual(variantesDeCodigo('   '), []);
  });
});

describe('codigosParaConsulta — uma ida ao banco por lote', () => {
  it('junta todas as variantes sem repetição', () => {
    const codigos = codigosParaConsulta([
      leitura('7891234567890'),
      leitura('7891234567890'),
      leitura('123456789012'),
    ]);

    assert.equal(new Set(codigos).size, codigos.length, 'não deve repetir código');
    assert.ok(codigos.includes('7891234567890'));
    assert.ok(codigos.includes('0123456789012'));
  });
});

describe('resolverLeituras — o produto certo, ou a pendência', () => {
  const mapa = new Map([
    ['7891234567890', { produto_id: '10', fator_conversao: '1' }],
    ['17891234567890', { produto_id: '10', fator_conversao: '12' }],
    ['PERF-0001', { produto_id: '11', fator_conversao: '1' }],
  ]);

  it('resolve pelo código de barras e traz o fator do código bipado', () => {
    const [r] = resolverLeituras([leitura('7891234567890')], mapa);
    assert.equal(r.produto_id, '10');
    assert.equal(r.fator_conversao, '1');
    assert.equal(r.status, 'APLICADO');
  });

  it('bipar a caixa fechada traz o fator do DUN-14, não o da unidade', () => {
    const [r] = resolverLeituras([leitura('17891234567890')], mapa);
    assert.equal(r.produto_id, '10');
    assert.equal(r.fator_conversao, '12');
  });

  it('resolve pelo código de produto quando não há código de barras', () => {
    const [r] = resolverLeituras([leitura('PERF-0001')], mapa);
    assert.equal(r.produto_id, '11');
  });

  it('encontra pela variante com zero à esquerda', () => {
    const comUpc = new Map([['0123456789012', { produto_id: '20', fator_conversao: '1' }]]);
    const [r] = resolverLeituras([leitura('123456789012')], comUpc);
    assert.equal(r.produto_id, '20');
  });

  it('NUNCA descarta a leitura desconhecida — vira pendência', () => {
    const [r] = resolverLeituras([leitura('999999999')], mapa);
    assert.equal(r.produto_id, null);
    assert.equal(r.status, 'PRODUTO_NAO_ENCONTRADO');
    assert.equal(r.codigo_lido, '999999999', 'o código lido continua gravado');
    assert.equal(r.quantidade, 1, 'a quantidade lida continua gravada');
  });

  it('grava o código já normalizado', () => {
    const [r] = resolverLeituras([leitura('7891234567890\r\n')], mapa);
    assert.equal(r.codigo_lido, '7891234567890');
    assert.equal(r.produto_id, '10');
  });

  it('preserva o client_uuid gerado no dispositivo', () => {
    const [r] = resolverLeituras([leitura('7891234567890', { uuid: 'abc' })], mapa);
    assert.equal(r.client_uuid, 'abc');
  });
});

describe('deduplicarLote — RN-09 começa antes do banco', () => {
  it('mantém a primeira ocorrência e reporta a repetida', () => {
    const a = leitura('111', { uuid: 'u1' });
    const b = leitura('222', { uuid: 'u2' });
    const repetida = leitura('111', { uuid: 'u1' });

    const { unicas, repetidas } = deduplicarLote([a, b, repetida]);

    assert.equal(unicas.length, 2);
    assert.deepEqual(unicas.map((l) => l.client_uuid), ['u1', 'u2']);
    assert.deepEqual(repetidas, ['u1']);
  });

  it('lote sem repetição sai intacto', () => {
    const lote = [leitura('1', { uuid: 'a' }), leitura('2', { uuid: 'b' })];
    const { unicas, repetidas } = deduplicarLote(lote);
    assert.equal(unicas.length, 2);
    assert.equal(repetidas.length, 0);
  });
});
