import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import parser, { dividirLinha, detectarDelimitador } from '../../../src/services/importacao/parserCsv.js';

/** RN-01/RN-03 — leitura do arquivo de saldo. */

async function arquivoTemporario(conteudo, nome = 'teste.csv') {
  const dir = await mkdtemp(join(tmpdir(), 'sl-csv-'));
  const caminho = join(dir, nome);
  await writeFile(caminho, conteudo, 'utf-8');
  return { caminho, limpar: () => rm(dir, { recursive: true, force: true }) };
}

describe('dividirLinha', () => {
  it('separa campos simples', () => {
    assert.deepEqual(dividirLinha('A;B;C', ';').campos, ['A', 'B', 'C']);
  });

  it('respeita o delimitador dentro de aspas', () => {
    const { campos } = dividirLinha('"PERFUME XYZ; 100ML";10;5,50', ';');
    assert.deepEqual(campos, ['PERFUME XYZ; 100ML', '10', '5,50']);
  });

  it('trata aspas escapadas', () => {
    const { campos } = dividirLinha('"CAIXA ""GRANDE""";2', ';');
    assert.deepEqual(campos, ['CAIXA "GRANDE"', '2']);
  });

  it('preserva campos vazios', () => {
    assert.deepEqual(dividirLinha('A;;C', ';').campos, ['A', '', 'C']);
    assert.deepEqual(dividirLinha(';;', ';').campos, ['', '', '']);
  });

  it('sinaliza aspas não fechadas para continuar na próxima linha', () => {
    const resultado = dividirLinha('"descricao com', ';');
    assert.equal(resultado.aberto, true);
  });
});

describe('detectarDelimitador', () => {
  it('reconhece ponto e vírgula', () => {
    assert.equal(detectarDelimitador('CODIGO;DESCRICAO;SALDO'), ';');
  });

  it('reconhece vírgula', () => {
    assert.equal(detectarDelimitador('CODIGO,DESCRICAO,SALDO'), ',');
  });

  it('reconhece tabulação', () => {
    assert.equal(detectarDelimitador('CODIGO\tDESCRICAO\tSALDO'), '\t');
  });

  it('não se confunde com vírgula decimal quando o separador é ponto e vírgula', () => {
    assert.equal(detectarDelimitador('CODIGO;DESCRICAO;CUSTO;PRECO'), ';');
  });
});

describe('lerLinhas', () => {
  it('lê o arquivo e ignora o cabeçalho', async () => {
    const { caminho, limpar } = await arquivoTemporario(
      'CODIGO;DESCRICAO;SALDO\nP1;Perfume;10\nP2;Sabonete;5\n',
    );
    try {
      const linhas = [];
      for await (const l of parser.lerLinhas(caminho)) linhas.push(l);

      assert.equal(linhas.length, 2);
      assert.deepEqual(linhas[0].cabecalho, ['CODIGO', 'DESCRICAO', 'SALDO']);
      assert.deepEqual(linhas[0].campos, ['P1', 'Perfume', '10']);
      assert.equal(linhas[1].indice, 2);
    } finally {
      await limpar();
    }
  });

  it('ignora linhas totalmente vazias no fim do arquivo', async () => {
    const { caminho, limpar } = await arquivoTemporario('A;B\n1;2\n\n\n');
    try {
      const linhas = [];
      for await (const l of parser.lerLinhas(caminho)) linhas.push(l);
      assert.equal(linhas.length, 1);
    } finally {
      await limpar();
    }
  });

  it('remove BOM da primeira coluna', async () => {
    const { caminho, limpar } = await arquivoTemporario('﻿CODIGO;SALDO\nP1;10\n');
    try {
      const linhas = [];
      for await (const l of parser.lerLinhas(caminho)) linhas.push(l);
      assert.equal(
        linhas[0].cabecalho[0],
        'CODIGO',
        'BOM não removido faria a coluna "CODIGO" nunca casar no mapeamento',
      );
    } finally {
      await limpar();
    }
  });

  it('junta campo com quebra de linha entre aspas', async () => {
    const { caminho, limpar } = await arquivoTemporario(
      'CODIGO;DESCRICAO\nP1;"Perfume\nedição limitada"\n',
    );
    try {
      const linhas = [];
      for await (const l of parser.lerLinhas(caminho)) linhas.push(l);
      assert.equal(linhas.length, 1);
      assert.match(linhas[0].campos[1], /Perfume\nedição limitada/);
    } finally {
      await limpar();
    }
  });

  it('respeita linha de cabeçalho deslocada', async () => {
    const { caminho, limpar } = await arquivoTemporario(
      'Relatorio de estoque\nGerado em 20/08/2026\nCODIGO;SALDO\nP1;10\n',
    );
    try {
      const linhas = [];
      for await (const l of parser.lerLinhas(caminho, { linhaCabecalho: 3 })) linhas.push(l);
      assert.deepEqual(linhas[0].cabecalho, ['CODIGO', 'SALDO']);
      assert.deepEqual(linhas[0].campos, ['P1', '10']);
    } finally {
      await limpar();
    }
  });
});

describe('lerAmostra', () => {
  it('devolve colunas e as primeiras linhas', async () => {
    const linhas = Array.from({ length: 50 }, (_, i) => `P${i};Produto ${i};${i}`).join('\n');
    const { caminho, limpar } = await arquivoTemporario(`CODIGO;DESCRICAO;SALDO\n${linhas}\n`);
    try {
      const amostra = await parser.lerAmostra(caminho, { limite: 5 });
      assert.deepEqual(amostra.colunas, ['CODIGO', 'DESCRICAO', 'SALDO']);
      assert.equal(amostra.amostra.length, 5);
      assert.equal(amostra.delimitador, ';');
    } finally {
      await limpar();
    }
  });

  it('devolve as colunas mesmo sem nenhuma linha de dados', async () => {
    const { caminho, limpar } = await arquivoTemporario('CODIGO;DESCRICAO;SALDO\n');
    try {
      const amostra = await parser.lerAmostra(caminho);
      assert.deepEqual(amostra.colunas, ['CODIGO', 'DESCRICAO', 'SALDO']);
      assert.equal(amostra.amostra.length, 0);
    } finally {
      await limpar();
    }
  });
});
