import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import mapeamento, {
  aplicarMapeamento,
  normalizarNome,
  sugerirMapeamento,
  validarMapeamento,
} from '../../../src/services/importacao/mapeamentoService.js';
import validacao from '../../../src/services/importacao/validacaoService.js';

/** RN-01 e RN-03 — mapeamento de colunas e validação de linha. */

describe('normalizarNome', () => {
  it('remove acentos, espaços e pontuação', () => {
    assert.equal(normalizarNome('Descrição'), 'descricao');
    assert.equal(normalizarNome('PREÇO DE VENDA'), 'precodevenda');
    assert.equal(normalizarNome('Cód. Produto'), 'codproduto');
    assert.equal(normalizarNome('  ESTOQUE_MÍNIMO  '), 'estoqueminimo');
  });
});

describe('sugerirMapeamento — arquivo do briefing', () => {
  const colunas = [
    'Código do Produto', 'Descrição', 'Estoque', 'Estoque Mínimo', 'Estoque Máximo',
    'Custo', 'Preço de Venda', 'Total a Custo', 'Total a Venda',
  ];
  const { mapa, nao_mapeadas: naoMapeadas, faltando } = sugerirMapeamento(colunas);

  it('mapeia os campos obrigatórios', () => {
    assert.equal(mapa['Código do Produto'], 'codigo_produto');
    assert.equal(mapa.Estoque, 'quantidade');
    assert.deepEqual(faltando, []);
  });

  it('mapeia os campos financeiros', () => {
    assert.equal(mapa.Custo, 'custo_unitario');
    assert.equal(mapa['Preço de Venda'], 'preco_venda');
  });

  it('mapeia mínimo e máximo sem confundir com o estoque', () => {
    assert.equal(mapa['Estoque Mínimo'], 'estoque_minimo');
    assert.equal(mapa['Estoque Máximo'], 'estoque_maximo');
  });

  it('NÃO mapeia colunas de total — elas contêm dinheiro, não unidades', () => {
    assert.ok(naoMapeadas.includes('Total a Custo'));
    assert.ok(naoMapeadas.includes('Total a Venda'));
    assert.ok(!Object.values(mapa).includes(undefined));
  });
});

describe('sugerirMapeamento — variações de ERP', () => {
  it('reconhece abreviações', () => {
    const { mapa, faltando } = sugerirMapeamento(['COD', 'DESCR', 'QTDE', 'VLCUSTO']);
    assert.equal(mapa.COD, 'codigo_produto');
    assert.equal(mapa.QTDE, 'quantidade');
    assert.deepEqual(faltando, []);
  });

  it('reconhece SKU e SALDO', () => {
    const { mapa } = sugerirMapeamento(['SKU', 'SALDO ATUAL']);
    assert.equal(mapa.SKU, 'codigo_produto');
    assert.equal(mapa['SALDO ATUAL'], 'quantidade');
  });

  it('reporta o que falta quando o arquivo não tem quantidade', () => {
    const { faltando } = sugerirMapeamento(['CODIGO', 'DESCRICAO', 'CUSTO']);
    assert.deepEqual(faltando, ['quantidade']);
  });

  it('não atribui a mesma coluna a dois campos', () => {
    const { mapa } = sugerirMapeamento(['CODIGO', 'ESTOQUE']);
    const destinos = Object.values(mapa);
    assert.equal(new Set(destinos).size, destinos.length);
  });
});

describe('validarMapeamento', () => {
  it('aceita mapeamento completo', () => {
    const problemas = validarMapeamento(
      { CODIGO: 'codigo_produto', SALDO: 'quantidade' },
      ['CODIGO', 'SALDO'],
    );
    assert.deepEqual(problemas, []);
  });

  it('acusa campo obrigatório ausente', () => {
    const problemas = validarMapeamento({ CODIGO: 'codigo_produto' }, ['CODIGO']);
    assert.equal(problemas.length, 1);
    assert.match(problemas[0], /Saldo/);
  });

  it('acusa coluna inexistente no arquivo', () => {
    const problemas = validarMapeamento(
      { CODIGO: 'codigo_produto', INVENTADA: 'quantidade' },
      ['CODIGO'],
    );
    assert.ok(problemas.some((p) => /INVENTADA/.test(p)));
  });

  it('acusa o mesmo campo mapeado duas vezes', () => {
    const problemas = validarMapeamento(
      { CODIGO: 'codigo_produto', SALDO: 'quantidade', ESTOQUE: 'quantidade' },
      ['CODIGO', 'SALDO', 'ESTOQUE'],
    );
    assert.ok(problemas.some((p) => /mais de uma vez/.test(p)));
  });
});

describe('aplicarMapeamento', () => {
  it('preserva colunas não mapeadas em dados_extras', () => {
    const { item, extras } = aplicarMapeamento(
      ['P1', '10', 'CURVA A'],
      ['CODIGO', 'SALDO', 'CLASSIFICACAO'],
      { CODIGO: 'codigo_produto', SALDO: 'quantidade' },
    );
    assert.equal(item.codigo_produto, 'P1');
    assert.deepEqual(extras, { CLASSIFICACAO: 'CURVA A' });
  });

  it('ignora colunas extras vazias', () => {
    const { extras } = aplicarMapeamento(['P1', '10', ''], ['CODIGO', 'SALDO', 'OBS'], {
      CODIGO: 'codigo_produto',
      SALDO: 'quantidade',
    });
    assert.deepEqual(extras, {});
  });
});

// ---------------------------------------------------------------------------

describe('validarLinha — erros bloqueantes', () => {
  const base = {
    cabecalho: ['CODIGO', 'SALDO', 'CUSTO'],
    mapa: { CODIGO: 'codigo_produto', SALDO: 'quantidade', CUSTO: 'custo_unitario' },
    numero: 2,
    separadorDecimal: ',',
  };

  const casos = [
    { campos: ['', '10', '5,00'], codigo: 'CODIGO_VAZIO' },
    { campos: ['P1', 'abc', '5,00'], codigo: 'QTD_INVALIDA' },
    { campos: ['P1', '-5', '5,00'], codigo: 'QTD_NEGATIVA' },
    { campos: ['P1', '10', 'xyz'], codigo: 'CUSTO_INVALIDO' },
    { campos: ['P1', '10', '-5,00'], codigo: 'CUSTO_NEGATIVO' },
  ];

  for (const caso of casos) {
    it(`${caso.codigo} descarta a linha`, () => {
      const r = validacao.validarLinha({ ...base, campos: caso.campos, codigosVistos: new Set() });
      assert.equal(r.item, null, 'linha com erro não pode virar item de snapshot');
      assert.equal(r.ocorrencias.at(-1).erro_codigo, caso.codigo);
      assert.equal(r.ocorrencias.at(-1).severidade, 'ERRO');
    });
  }

  it('detecta código duplicado dentro do arquivo', () => {
    const vistos = new Set();
    const primeira = validacao.validarLinha({ ...base, campos: ['P1', '10', '5,00'], codigosVistos: vistos });
    const segunda = validacao.validarLinha({ ...base, campos: ['P1', '20', '5,00'], codigosVistos: vistos });

    assert.ok(primeira.item);
    assert.equal(segunda.item, null);
    assert.equal(segunda.ocorrencias[0].erro_codigo, 'CODIGO_DUPLICADO');
  });
});

describe('validarLinha — avisos não bloqueiam', () => {
  const base = {
    cabecalho: ['CODIGO', 'SALDO', 'CUSTO'],
    mapa: { CODIGO: 'codigo_produto', SALDO: 'quantidade', CUSTO: 'custo_unitario' },
    numero: 2,
    separadorDecimal: ',',
  };

  it('custo zerado gera aviso mas mantém a linha', () => {
    const r = validacao.validarLinha({ ...base, campos: ['P1', '10', '0'], codigosVistos: new Set() });
    assert.ok(r.item, 'custo zerado não pode impedir a auditoria');
    assert.equal(r.ocorrencias[0].erro_codigo, 'CUSTO_ZERO');
    assert.equal(r.ocorrencias[0].severidade, 'AVISO');
  });

  it('linha com menos colunas que o cabeçalho gera aviso', () => {
    const r = validacao.validarLinha({ ...base, campos: ['P1', '10'], codigosVistos: new Set() });
    assert.ok(r.item);
    assert.equal(r.ocorrencias[0].erro_codigo, 'COLUNAS_A_MENOS');
    assert.equal(r.ocorrencias[0].severidade, 'AVISO');
  });

  it('saldo zero é aceito por padrão', () => {
    const r = validacao.validarLinha({ ...base, campos: ['P1', '0', '5,00'], codigosVistos: new Set() });
    assert.ok(r.item);
    assert.equal(r.item.quantidade, '0');
  });

  it('custo e preço ausentes viram zero, não erro', () => {
    const r = validacao.validarLinha({
      cabecalho: ['CODIGO', 'SALDO'],
      mapa: { CODIGO: 'codigo_produto', SALDO: 'quantidade' },
      numero: 2,
      campos: ['P1', '10'],
      codigosVistos: new Set(),
    });
    assert.equal(r.item.custo_unitario, '0');
    assert.equal(r.item.preco_venda, '0');
  });
});

describe('validarContraCadastro', () => {
  it('avisa sobre produto sem cadastro sem bloquear', () => {
    const ocorrencias = validacao.validarContraCadastro(
      [{ linha: 2, codigo_produto: 'P9', descricao: 'Novo' }],
      new Map(),
    );
    assert.equal(ocorrencias[0].erro_codigo, 'PRODUTO_NAO_CADASTRADO');
    assert.equal(ocorrencias[0].severidade, 'AVISO');
  });

  it('avisa quando a descrição do arquivo difere do cadastro', () => {
    const ocorrencias = validacao.validarContraCadastro(
      [{ linha: 2, codigo_produto: 'P1', descricao: 'Perfume 100ml' }],
      new Map([['P1', { id: 1, descricao: 'PERFUME XYZ 100ML' }]]),
    );
    assert.equal(ocorrencias[0].erro_codigo, 'DESCRICAO_DIVERGENTE');
  });

  it('não avisa quando a descrição bate ignorando caixa', () => {
    const ocorrencias = validacao.validarContraCadastro(
      [{ linha: 2, codigo_produto: 'P1', descricao: 'perfume xyz' }],
      new Map([['P1', { id: 1, descricao: 'PERFUME XYZ' }]]),
    );
    assert.deepEqual(ocorrencias, []);
  });
});

describe('resumir', () => {
  it('separa erros de avisos e conta por código', () => {
    const resumo = validacao.resumir([
      { erro_codigo: 'QTD_INVALIDA', severidade: 'ERRO' },
      { erro_codigo: 'QTD_INVALIDA', severidade: 'ERRO' },
      { erro_codigo: 'CUSTO_ZERO', severidade: 'AVISO' },
    ]);
    assert.equal(resumo.total_erros, 2);
    assert.equal(resumo.total_avisos, 1);
    assert.equal(resumo.por_codigo.QTD_INVALIDA, 2);
  });
});

describe('catálogo de campos', () => {
  it('declara exatamente dois campos obrigatórios', () => {
    assert.deepEqual(mapeamento.CAMPOS_OBRIGATORIOS, ['codigo_produto', 'quantidade']);
  });
});

describe('validarLinha — ignorarSemSaldo', () => {
  const base = {
    cabecalho: ['codigo', 'qtd', 'custo'],
    mapa: { codigo: 'codigo_produto', qtd: 'quantidade', custo: 'custo_unitario' },
    numero: 2,
  };

  it('ignora quantidade zero e negativa sem gerar ocorrência', () => {
    for (const qtd of ['0', '-5']) {
      const r = validacao.validarLinha({
        ...base, campos: ['P1', qtd, 'xx'], codigosVistos: new Set(), ignorarSemSaldo: true,
      });
      assert.equal(r.item, null);
      assert.equal(r.ignorada, true);
      assert.deepEqual(r.ocorrencias, []);
    }
  });

  it('não acusa duplicidade em linha sem saldo e mantém a com saldo', () => {
    const vistos = new Set();
    validacao.validarLinha({ ...base, campos: ['P1', '0', '1,00'], codigosVistos: vistos, ignorarSemSaldo: true });
    const r = validacao.validarLinha({ ...base, campos: ['P1', '10', '1,00'], codigosVistos: vistos, ignorarSemSaldo: true });
    assert.ok(r.item);
    assert.equal(r.ignorada, undefined);
  });

  it('quantidade ilegível continua sendo erro', () => {
    const r = validacao.validarLinha({
      ...base, campos: ['P1', 'abc', '1,00'], codigosVistos: new Set(), ignorarSemSaldo: true,
    });
    assert.equal(r.ocorrencias[0].erro_codigo, 'QTD_INVALIDA');
  });
});
