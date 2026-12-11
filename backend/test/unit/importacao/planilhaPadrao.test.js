import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { normalizarCodigoProduto } from '../../../src/utils/normalizacaoPlanilha.js';
import {
  NumeroDaPlanilha, detectarSeparadorDecimal, normalizarDecimal,
} from '../../../src/utils/numero.js';
import { expandirUpcE, interpretarCodigoBarras } from '../../../src/utils/codigoBarras.js';
import { variantesDeCodigo } from '../../../src/services/contagem/resolvedorCodigo.js';
import parserCsv from '../../../src/services/importacao/parserCsv.js';
import parserXlsx from '../../../src/services/importacao/parserXlsx.js';
import { sugerirMapeamento } from '../../../src/services/importacao/mapeamentoService.js';
import validacao from '../../../src/services/importacao/validacaoService.js';
import { limparCategoria, resolverColunas } from '../../../src/services/cadastro/colunasProduto.js';
import { CABECALHOS, gerarModelo } from '../../../src/services/importacao/planilhaPadrao.js';

/**
 * Planilha padrão — as duas importações (saldo da loja e SKUs por loja) e a
 * bipagem tratam o código do produto, o EAN e os números do MESMO jeito.
 * Cada teste aqui é um caso real em que, antes, um lado não casava com o outro.
 */

async function comArquivo(nome, conteudo, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'sl-planilha-'));
  const caminho = join(dir, nome);
  try {
    await writeFile(caminho, conteudo);
    return await fn(caminho);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('normalizarCodigoProduto — a regra única do SKU', () => {
  it('remove espaços, inclusive internos, e preserva zeros e maiúsculas', () => {
    assert.deepEqual(normalizarCodigoProduto('  000 123 '), { codigo: '000123' });
    assert.deepEqual(normalizarCodigoProduto('abC-1'), { codigo: 'abC-1' });
  });

  it('recusa notação científica — o Excel já perdeu os dígitos', () => {
    assert.equal(normalizarCodigoProduto('7,89E+12').erro, 'NOTACAO_CIENTIFICA');
    assert.equal(normalizarCodigoProduto('7.89e12').erro, 'NOTACAO_CIENTIFICA');
  });

  it('recusa código acima de 50 caracteres em vez de estourar no banco', () => {
    assert.equal(normalizarCodigoProduto('9'.repeat(51)).erro, 'LONGO_DEMAIS');
    assert.equal(normalizarCodigoProduto('9'.repeat(50)).erro, undefined);
  });

  it('vazio é erro VAZIO', () => {
    assert.equal(normalizarCodigoProduto('   ').erro, 'VAZIO');
  });
});

describe('números de célula XLSX — o bug do saldo 10×', () => {
  it('decimal nativo não é reinterpretado com separador vírgula', () => {
    assert.equal(normalizarDecimal(new NumeroDaPlanilha(12.5), { decimal: ',' }), '12.5');
    assert.equal(normalizarDecimal(new NumeroDaPlanilha(1234.56), { decimal: ',' }), '1234.56');
    // O mesmo texto vindo de CSV segue o separador escolhido: o ponto contradiz a vírgula, então
    // não é convertido (antes virava 125, ×10) — ver test/unit/numeroFormato.test.js.
    assert.equal(normalizarDecimal('12.5', { decimal: ',' }), null);
    assert.equal(normalizarDecimal('1.250', { decimal: ',' }), '1250');
  });

  it('detecção de separador não infere sem voto inequívoco', () => {
    assert.equal(detectarSeparadorDecimal(['10', '20']), '');
    // Número nativo do XLSX não vota.
    assert.equal(detectarSeparadorDecimal([new NumeroDaPlanilha(1.5), '2,5']), ',');
  });

  it('validarLinha do saldo aceita decimal de XLSX com separador vírgula', () => {
    const { item } = validacao.validarLinha({
      campos: ['10001', new NumeroDaPlanilha(3.5), new NumeroDaPlanilha(24.5)],
      cabecalho: ['SKU *', 'Saldo', 'Custo unitário'],
      mapa: { 'SKU *': 'codigo_produto', Saldo: 'quantidade', 'Custo unitário': 'custo_unitario' },
      numero: 2,
      separadorDecimal: ',',
      codigosVistos: new Set(),
    });
    assert.equal(item.quantidade, '3.5');
    assert.equal(item.custo_unitario, '24.5');
  });

  it('validarLinha do saldo normaliza o SKU como a importação de SKUs', () => {
    const { item, ocorrencias } = validacao.validarLinha({
      campos: [' 100 01 ', '5'],
      cabecalho: ['SKU', 'Saldo'],
      mapa: { SKU: 'codigo_produto', Saldo: 'quantidade' },
      numero: 2,
      codigosVistos: new Set(),
    });
    assert.equal(item.codigo_produto, '10001');
    assert.deepEqual(ocorrencias.filter((o) => o.severidade === 'ERRO'), []);
  });

  it('validarLinha do saldo recusa SKU em notação científica com código próprio', () => {
    const { item, ocorrencias } = validacao.validarLinha({
      campos: ['7,89E+12', '5'],
      cabecalho: ['SKU', 'Saldo'],
      mapa: { SKU: 'codigo_produto', Saldo: 'quantidade' },
      numero: 2,
      codigosVistos: new Set(),
    });
    assert.equal(item, null);
    assert.equal(ocorrencias[0].erro_codigo, 'CODIGO_NOTACAO_CIENTIFICA');
  });

  it('código de barras fora do padrão no saldo é importado, com aviso', () => {
    const { item, ocorrencias } = validacao.validarLinha({
      campos: ['10001', '5', '123'],
      cabecalho: ['SKU', 'Saldo', 'EAN'],
      mapa: { SKU: 'codigo_produto', Saldo: 'quantidade', EAN: 'codigo_barras' },
      numero: 2,
      codigosVistos: new Set(),
    });
    assert.ok(item);
    assert.equal(item.codigo_barras, '123');
    assert.equal(ocorrencias[0].erro_codigo, 'EAN_INVALIDO');
    assert.equal(ocorrencias[0].severidade, 'AVISO');
  });
});

describe('códigos de barras — importação e bipagem concordam', () => {
  it('GTIN-14 com zero à esquerda é guardado como o EAN-13', () => {
    assert.deepEqual(interpretarCodigoBarras('07890000000017'), { codigo: '7890000000017', tipo: 'EAN13' });
  });

  it('UPC-E é guardado já expandido para UPC-A', () => {
    assert.equal(expandirUpcE('04252614'), '042100005264');
    assert.deepEqual(interpretarCodigoBarras('04252614'), { codigo: '042100005264', tipo: 'UPC' });
  });

  it('a bipagem tenta as mesmas formas que a importação guarda', () => {
    assert.ok(variantesDeCodigo('04252614').includes('042100005264'));
    assert.ok(variantesDeCodigo('07890000000017').includes('7890000000017'));
    assert.ok(variantesDeCodigo('7890000000017').includes('07890000000017'));
  });
});

describe('CSV do Excel brasileiro (Windows-1252)', () => {
  it('lê o cabeçalho acentuado em vez de recusar o arquivo', async () => {
    const conteudo = Buffer.from('SKU;Descrição;Saldo\r\n10001;Perfume Lavanda;3\r\n', 'latin1');
    await comArquivo('saldo.csv', conteudo, async (caminho) => {
      const { colunas } = await parserCsv.lerCabecalho(caminho);
      assert.deepEqual(colunas, ['SKU', 'Descrição', 'Saldo']);
      const linhas = [];
      for await (const l of parserCsv.lerLinhas(caminho)) linhas.push(l.campos);
      assert.deepEqual(linhas, [['10001', 'Perfume Lavanda', '3']]);
    });
  });

  it('UTF-8 continua UTF-8', async () => {
    await comArquivo('saldo.csv', 'SKU;Descrição\n1;Pó\n', async (caminho) => {
      assert.equal(await parserCsv.detectarEncoding(caminho), 'utf-8');
    });
  });
});

describe('mapeamento — mesmo vocabulário nas duas importações', () => {
  it('"Cód. Barras" não vira o código do produto', () => {
    const { mapa } = sugerirMapeamento(['Cód. Barras', 'Descrição', 'Estoque']);
    assert.notEqual(mapa['Cód. Barras'], 'codigo_produto');
    assert.equal(mapa['Cód. Barras'], 'codigo_barras');
  });

  it('o modelo único é reconhecido sem ajuste pelo saldo e pelos SKUs', () => {
    const { mapa, faltando } = sugerirMapeamento([...CABECALHOS]);
    assert.deepEqual(faltando, []);
    assert.equal(mapa['SKU *'], 'codigo_produto');
    assert.equal(mapa['EAN/GTIN'], 'codigo_barras');
    assert.equal(mapa.Saldo, 'quantidade');
    assert.equal(mapa['Custo unitário'], 'custo_unitario');

    const colunas = resolverColunas([...CABECALHOS]);
    assert.deepEqual(colunas.faltando, []);
    const campos = new Set(colunas.mapa.values());
    for (const campo of ['codigo_produto', 'descricao', 'codigo_barras', 'categoria', 'unidade_medida']) {
      assert.ok(campos.has(campo), `a importação de SKUs deveria reconhecer ${campo}`);
    }
  });

  it('o modelo baixado é lido de volta com os mesmos cabeçalhos e o decimal certo', async () => {
    const buffer = Buffer.from(await gerarModelo());
    await comArquivo('modelo.xlsx', buffer, async (caminho) => {
      const { colunas } = await parserXlsx.lerCabecalho(caminho);
      assert.deepEqual(colunas, [...CABECALHOS]);

      const linhas = [];
      for await (const l of parserXlsx.lerLinhas(caminho)) linhas.push(l);
      const saldo = CABECALHOS.indexOf('Saldo');
      assert.equal(normalizarDecimal(linhas[1].campos[saldo], { decimal: ',' }), '3.5');
    });
  });
});

describe('Categoria vinda do relatório de saldo do ERP', () => {
  it('"Quebra 2" é reconhecida como categoria; "Quebra 1" (a loja) segue ignorada', () => {
    const r = resolverColunas(['Quebra 1', 'Quebra 2', 'Codigo', 'Descrição', 'Estoque']);
    assert.deepEqual([...r.mapa.values()], ['categoria', 'codigo_produto', 'descricao']);
    assert.ok(r.ignoradas.includes('Quebra 1'));
  });

  it('tira o prefixo "Seção: N - " e deixa só o nome', () => {
    assert.equal(limparCategoria('Seção: 3 - PERFUMARIA'), 'PERFUMARIA');
    assert.equal(limparCategoria('Seção: 20 - CUIDADOS COM A PELE'), 'CUIDADOS COM A PELE');
    assert.equal(limparCategoria('Seção: 4 - HOME  CARE'), 'HOME CARE');
  });

  it('"SEM SECAO" e seções desativadas não são categoria; texto livre vai em maiúsculas', () => {
    assert.equal(limparCategoria('SEM SECAO'), '');
    assert.equal(limparCategoria('Seção: 12 - DESATIVADA'), '');
    assert.equal(limparCategoria('Seção: 1 - Desativ.'), '');
    assert.equal(limparCategoria('Seção: 31 - GIFTS (DESATIVADO)'), '');
    assert.equal(limparCategoria('Perfumaria'), 'PERFUMARIA');
  });
});
