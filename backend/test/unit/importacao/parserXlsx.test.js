import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ExcelJS from 'exceljs';

import parserXlsx, { valorDaCelula } from '../../../src/services/importacao/parserXlsx.js';
import { NumeroDaPlanilha } from '../../../src/utils/numero.js';

/**
 * Leitura de XLSX.
 *
 * Este arquivo nasceu de um defeito real: o `WorkbookReader` do exceljs 4.4.0
 * perde entradas do zip quando `xl/workbook.xml` é a última delas — que é
 * exatamente como o próprio exceljs grava. Medido antes da correção: ~70% de
 * falha, não determinística, no mesmo arquivo. Como não havia teste nenhum
 * deste parser (só do de CSV), o problema só apareceu quando a importação de
 * SKUs tentou reler o modelo que o sistema mesmo gera.
 *
 * Por ser uma falha de CORRIDA, um teste que lê o arquivo uma vez não prova
 * nada: passaria em 3 de cada 10 execuções. Por isso os testes abaixo repetem
 * a leitura — é a repetição que é o teste.
 */

const REPETICOES = 12;

let pasta;
let caminho;

before(async () => {
  pasta = await mkdtemp(join(tmpdir(), 'sl-parser-xlsx-'));
  caminho = join(pasta, 'planilha.xlsx');

  const workbook = new ExcelJS.Workbook();
  const aba = workbook.addWorksheet('Produtos');
  aba.columns = [
    { header: 'SKU', key: 'sku', width: 14 },
    { header: 'Nome do produto', key: 'nome', width: 30 },
    { header: 'EAN/GTIN', key: 'ean', width: 18 },
  ];
  aba.addRow({ sku: '10001', nome: 'Perfume Amadeirado', ean: '7890000000017' });
  aba.addRow({ sku: '10002', nome: 'Hidratante Corporal', ean: null });

  // Segunda aba: reproduz o formato do modelo de importação, que é onde o
  // defeito apareceu. O parser precisa ler só a primeira.
  const instrucoes = workbook.addWorksheet('Instruções');
  instrucoes.addRow(['Coluna', 'O que preencher']);
  instrucoes.addRow(['SKU', 'Código interno do produto']);

  await writeFile(caminho, Buffer.from(await workbook.xlsx.writeBuffer()));
});

after(async () => {
  await rm(pasta, { recursive: true, force: true });
});

describe('parserXlsx', () => {
  it('lê o cabeçalho de forma estável, repetição após repetição', async () => {
    for (let i = 0; i < REPETICOES; i += 1) {
      const { colunas } = await parserXlsx.lerCabecalho(caminho);
      assert.deepEqual(colunas, ['SKU', 'Nome do produto', 'EAN/GTIN'],
        `leitura ${i + 1} devolveu um cabeçalho diferente`);
    }
  });

  it('lê as linhas de forma estável, repetição após repetição', async () => {
    for (let i = 0; i < REPETICOES; i += 1) {
      const linhas = [];
      for await (const linha of parserXlsx.lerLinhas(caminho)) linhas.push(linha);

      assert.equal(linhas.length, 2, `leitura ${i + 1} devolveu outra quantidade de linhas`);
      assert.deepEqual(linhas[0].campos.slice(0, 3),
        ['10001', 'Perfume Amadeirado', '7890000000017']);
      assert.deepEqual(linhas[0].cabecalho, ['SKU', 'Nome do produto', 'EAN/GTIN']);
      assert.equal(linhas[1].campos[0], '10002');
    }
  });

  it('lê cabeçalho e linhas na mesma execução (o caminho de `lerAmostra`)', async () => {
    // A sequência que quebrava: dois leitores sobre o mesmo arquivo seguidos.
    for (let i = 0; i < REPETICOES; i += 1) {
      const amostra = await parserXlsx.lerAmostra(caminho, { limite: 10 });
      assert.equal(amostra.colunas.length, 3);
      assert.equal(amostra.amostra.length, 2);
    }
  });

  it('lê só a primeira aba, ignorando as demais', async () => {
    const linhas = [];
    for await (const linha of parserXlsx.lerLinhas(caminho)) linhas.push(linha);
    // "Instruções" tem 2 linhas; se elas vazassem, viriam 4 no total.
    assert.equal(linhas.length, 2);
    assert.ok(!linhas.some((l) => l.campos.includes('Código interno do produto')));
  });

  it('lê a aba pedida pelo nome', async () => {
    const { colunas } = await parserXlsx.lerCabecalho(caminho, { aba: 'Instruções' });
    assert.deepEqual(colunas, ['Coluna', 'O que preencher']);
  });
});

describe('parserXlsx · valorDaCelula', () => {
  it('normaliza os tipos que o Excel entrega numa célula', () => {
    assert.equal(valorDaCelula(null), '');
    assert.equal(valorDaCelula(undefined), '');
    assert.equal(valorDaCelula('  texto  '), 'texto');
    assert.equal(valorDaCelula(42), '42');
    // Código longo lido como número não pode virar notação científica.
    assert.equal(valorDaCelula(7890000000017), '7890000000017');
    // Decimal nativo continua string para o resto da importação, mas marcado
    // como número — `normalizarDecimal` não o reinterpreta com o separador.
    assert.equal(String(valorDaCelula(1.5)), '1.5');
    assert.ok(valorDaCelula(1.5) instanceof NumeroDaPlanilha);
    assert.equal(valorDaCelula({ formula: 'A1*2', result: 84 }), '84');
    assert.equal(valorDaCelula({ richText: [{ text: 'Per' }, { text: 'fume' }] }), 'Perfume');
    assert.equal(valorDaCelula({ error: '#N/A' }), '');
  });
});
