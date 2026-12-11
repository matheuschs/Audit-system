import ExcelJS from 'exceljs';

/**
 * Planilha padrão do StockLens — UM layout para as duas importações.
 *
 * Antes, saldo da loja (por auditoria) e SKUs por loja (cadastro) tinham
 * nomes de coluna, sinônimos e modelos próprios, e a mesma informação
 * ("o código do produto") era chamada de "Código" num e "SKU" no outro. O
 * resultado era o arquivo de um não servir no outro e o SKU de um não casar
 * com o do outro.
 *
 * Agora as duas importações aceitam o MESMO arquivo:
 *
 *   · a importação de SKUs lê SKU, nome, EAN, categoria, unidade… e ignora
 *     Saldo/Custo/Preço (saldo não é atributo de produto — ver
 *     `cadastro/colunasProduto.js`);
 *   · a importação de saldo lê SKU, EAN, nome, Saldo, Custo e Preço, e guarda
 *     o resto em `dados_extras`.
 *
 * Os sinônimos de coluna abaixo são a fonte única dos dois lados — quem
 * monta a planilha à mão, ou exporta do ERP, cai no mesmo vocabulário.
 */

/** Sinônimos já normalizados (`mapeamentoService.normalizarNome`). */
export const SINONIMOS = Object.freeze({
  sku: ['sku', 'codigo', 'codigoproduto', 'codproduto', 'cod', 'item', 'codigodoproduto',
    'referencia', 'ref', 'codigointerno', 'codsku'],
  descricao: ['descricao', 'nome', 'produto', 'nomeproduto', 'nomedoproduto', 'descricaoproduto',
    'descricaodoproduto', 'especificacao'],
  ean: ['ean', 'gtin', 'eangtin', 'gtinean', 'ean13', 'codigobarras', 'codigodebarras',
    'codbarras', 'barras', 'codigoean'],
  // "quebra2": o relatório de saldo do ERP traz a seção na segunda coluna de quebra.
  categoria: ['categoria', 'departamento', 'secao', 'grupo', 'quebra2'],
  unidade: ['unidade', 'un', 'um', 'unidademedida', 'unidadedemedida', 'unidadedevenda',
    'embalagem'],
  saldo: ['saldo', 'estoque', 'quantidade', 'qtd', 'qtde', 'saldoatual', 'estoqueatual',
    'quantidadeestoque', 'saldoestoque', 'qtdestoque'],
  custo: ['custo', 'custounitario', 'precocusto', 'valorcusto', 'customedio', 'custimedio',
    'custounit', 'vlcusto'],
  preco: ['preco', 'precovenda', 'precodevenda', 'valorvenda', 'vlvenda', 'precounitario',
    'precovarejo'],
});

/**
 * As colunas do modelo, na ordem em que aparecem. `usoSaldo`/`usoProdutos`
 * dizem o que cada importação faz com ela — é o texto da aba de instruções.
 */
const COLUNAS = [
  {
    cabecalho: 'SKU *', largura: 14, exemplos: ['10001', '10002'],
    ajuda: 'Código interno do produto, IGUAL nas duas importações. Formate a coluna como Texto '
      + 'para o Excel não apagar zeros à esquerda nem virar notação científica.',
    usoSaldo: 'Obrigatória', usoProdutos: 'Obrigatória',
  },
  {
    cabecalho: 'Nome do produto *', largura: 32,
    exemplos: ['Perfume Amadeirado 100ml', 'Hidratante Corporal 400ml'],
    ajuda: 'Descrição que aparece na contagem e nos relatórios.',
    usoSaldo: 'Opcional (o cadastro prevalece)', usoProdutos: 'Obrigatória',
  },
  {
    cabecalho: 'EAN/GTIN', largura: 16, exemplos: ['7890000000017', '7890000000024'],
    ajuda: 'Código de barras (8, 12, 13 ou 14 dígitos; o dígito verificador é conferido). No '
      + 'saldo, casa o produto pelo código de barras quando o SKU não for encontrado.',
    usoSaldo: 'Opcional', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Categoria', largura: 18, exemplos: ['Perfumaria', 'Dermocosméticos'],
    ajuda: 'Usada no recorte das auditorias cíclicas e nos indicadores por categoria.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Unidade', largura: 10, exemplos: ['UN', 'UN'],
    ajuda: 'UN, CX, KG, L… Em branco assume UN.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Saldo', largura: 10, exemplos: [12, 3.5],
    ajuda: 'Quantidade em estoque no sistema (estoque teórico). Use número; decimal com vírgula '
      + 'ou ponto.',
    usoSaldo: 'Obrigatória', usoProdutos: 'Ignorada',
  },
  {
    cabecalho: 'Custo unitário', largura: 14, exemplos: [89.9, 24.5],
    ajuda: 'Custo de uma unidade. Em branco vale zero (a divergência fica sem impacto financeiro).',
    usoSaldo: 'Opcional', usoProdutos: 'Ignorada',
  },
  {
    cabecalho: 'Preço de venda', largura: 14, exemplos: [149.9, 39.9],
    ajuda: 'Preço de venda de uma unidade.',
    usoSaldo: 'Opcional', usoProdutos: 'Ignorada',
  },
  {
    cabecalho: 'Subcategoria', largura: 16, exemplos: ['Masculino', ''],
    ajuda: 'Detalhamento opcional dentro da categoria.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Fabricante', largura: 18, exemplos: ['Fabricante Exemplo', ''],
    ajuda: 'Fabricante ou marca do produto.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Descrição reduzida', largura: 18, exemplos: ['Perf Amad 100ml', ''],
    ajuda: 'Versão curta (até 60 caracteres) para telas estreitas.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Crítico', largura: 10, exemplos: ['NAO', 'NAO'],
    ajuda: 'SIM marca o produto como crítico. Em branco assume NÃO.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
  {
    cabecalho: 'Ativo', largura: 10, exemplos: ['SIM', 'SIM'],
    ajuda: 'NÃO cadastra o produto desativado. Aceita SIM/NÃO, S/N ou A/I. Em branco assume SIM.',
    usoSaldo: 'Ignorada', usoProdutos: 'Opcional',
  },
];

/** Cabeçalhos do modelo, na ordem — exportados para os testes. */
export const CABECALHOS = Object.freeze(COLUNAS.map((c) => c.cabecalho));

/**
 * Gera o modelo. O ARQUIVO é o mesmo para as duas telas, de propósito.
 *
 * @returns {Promise<Buffer>}
 */
export async function gerarModelo() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'StockLens';
  workbook.created = new Date();

  const aba = workbook.addWorksheet('Produtos');
  aba.columns = COLUNAS.map((c, i) => ({
    header: c.cabecalho,
    key: `c${i}`,
    width: Math.max(c.largura, c.cabecalho.length + 4),
    // SKU e EAN como TEXTO: é o que impede o Excel de comer zeros e de
    // reescrever códigos longos em notação científica.
    style: i <= 2 ? { numFmt: '@' } : undefined,
  }));
  aba.getRow(1).font = { bold: true };
  for (const linha of [0, 1]) {
    aba.addRow(Object.fromEntries(COLUNAS.map((c, i) => [`c${i}`, c.exemplos[linha]])));
  }

  const instrucoes = workbook.addWorksheet('Instruções');
  instrucoes.columns = [
    { header: 'Coluna', key: 'coluna', width: 22 },
    { header: 'Importar saldo (auditoria)', key: 'saldo', width: 26 },
    { header: 'Importar SKUs (cadastro da loja)', key: 'produtos', width: 30 },
    { header: 'O que preencher', key: 'ajuda', width: 80 },
  ];
  instrucoes.getRow(1).font = { bold: true };
  instrucoes.addRows(COLUNAS.map((c) => ({
    coluna: c.cabecalho.replace(' *', ''),
    saldo: c.usoSaldo,
    produtos: c.usoProdutos,
    ajuda: c.ajuda,
  })));
  instrucoes.addRow({});
  const observacoes = [
    ['Mesmo arquivo', 'A mesma planilha serve para as duas importações: cada uma usa as colunas '
      + 'dela e ignora as outras.'],
    ['Ordem recomendada', 'Importe primeiro os SKUs da loja (cadastro) e depois o saldo da '
      + 'auditoria. Se o saldo vier antes, os produtos novos entram provisórios e a importação '
      + 'de SKUs completa o cadastro deles depois.'],
    ['Linhas de exemplo', 'As duas linhas preenchidas na aba "Produtos" são exemplo. Substitua '
      + 'pelos seus dados antes de importar.'],
  ];
  for (const [coluna, ajuda] of observacoes) instrucoes.addRow({ coluna, ajuda });

  return workbook.xlsx.writeBuffer();
}

export default { SINONIMOS, CABECALHOS, gerarModelo };
