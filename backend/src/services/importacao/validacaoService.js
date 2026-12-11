import {
  eanDoCodigoDeProduto, interpretarCodigoBarras, numeroComoCodigoDeBarras, skuCodeDoEan,
} from '../../utils/codigoBarras.js';
import { skuDoEan } from '../../utils/prefixosEan.js';
import { normalizarCodigoProduto } from '../../utils/normalizacaoPlanilha.js';
import { formatoNumericoAmbiguo, normalizarDecimal } from '../../utils/numero.js';
import {
  excedePrecoUnitario, excedeQuantidade, excedeValorTotal, totaisDoSaldoQueExcedem,
} from '../../utils/limitesNumericos.js';
import { RegraNegocioError } from '../../errors/AppError.js';
import { CAMPOS, aplicarMapeamento } from './mapeamentoService.js';

/**
 * Validação linha a linha do arquivo de saldo (RN-03).
 *
 * Distinção central: ERRO bloqueia a importação; AVISO não.
 *
 *   ERRO   → o dado está corrompido e importar produziria um saldo errado.
 *   AVISO  → o dado é utilizável, mas alguém precisa saber (produto sem
 *            cadastro, custo zerado, descrição diferente da cadastrada).
 *
 * Bloquear por produto não cadastrado travaria a auditoria por um problema de
 * cadastro — pior que auditar com um produto pendente de revisão (RN-04).
 */

export const SEVERIDADE = Object.freeze({ ERRO: 'ERRO', AVISO: 'AVISO' });

export const CODIGOS = Object.freeze({
  CODIGO_VAZIO: 'CODIGO_VAZIO',
  CODIGO_DUPLICADO: 'CODIGO_DUPLICADO',
  CODIGO_NOTACAO_CIENTIFICA: 'CODIGO_NOTACAO_CIENTIFICA',
  CODIGO_MUITO_LONGO: 'CODIGO_MUITO_LONGO',
  EAN_INVALIDO: 'EAN_INVALIDO',
  PRODUTO_CASADO_POR_EAN: 'PRODUTO_CASADO_POR_EAN',
  QTD_INVALIDA: 'QTD_INVALIDA',
  NUMERO_FORMATO_AMBIGUO: 'NUMERO_FORMATO_AMBIGUO',
  QTD_NEGATIVA: 'QTD_NEGATIVA',
  QTD_ZERO: 'QTD_ZERO',
  QTD_FORA_DO_LIMITE: 'QTD_FORA_DO_LIMITE',
  ESTOQUE_LIMITE_FORA_DO_LIMITE: 'ESTOQUE_LIMITE_FORA_DO_LIMITE',
  CUSTO_INVALIDO: 'CUSTO_INVALIDO',
  CUSTO_NEGATIVO: 'CUSTO_NEGATIVO',
  CUSTO_ZERO: 'CUSTO_ZERO',
  CUSTO_FORA_DO_LIMITE: 'CUSTO_FORA_DO_LIMITE',
  PRECO_INVALIDO: 'PRECO_INVALIDO',
  PRECO_NEGATIVO: 'PRECO_NEGATIVO',
  PRECO_FORA_DO_LIMITE: 'PRECO_FORA_DO_LIMITE',
  VALOR_TOTAL_FORA_DO_LIMITE: 'VALOR_TOTAL_FORA_DO_LIMITE',
  PRODUTO_NAO_CADASTRADO: 'PRODUTO_NAO_CADASTRADO',
  DESCRICAO_DIVERGENTE: 'DESCRICAO_DIVERGENTE',
  COLUNAS_A_MENOS: 'COLUNAS_A_MENOS',
});

/**
 * Valida uma linha já mapeada.
 *
 * @param {object} contexto
 * @param {string[]} contexto.campos     valores da linha
 * @param {string[]} contexto.cabecalho
 * @param {object} contexto.mapa         coluna → campo do sistema
 * @param {number} contexto.numero       número da linha no arquivo
 * @param {string} contexto.separadorDecimal
 * @param {Set<string>} contexto.codigosVistos  acumulador entre linhas
 * @param {boolean} contexto.permitirQuantidadeZero
 * @returns {{ item: object|null, ocorrencias: object[] }}
 */
export function validarLinha({
  campos,
  cabecalho,
  mapa,
  numero,
  separadorDecimal = ',',
  codigosVistos,
  permitirQuantidadeZero = true,
  ignorarSemSaldo = false,
  prefixosEan = [],
}) {
  const ocorrencias = [];
  const registrar = (codigo, mensagem, severidade, coluna, valor) =>
    ocorrencias.push({ linha_numero: numero, erro_codigo: codigo, mensagem, severidade, coluna, valor_original: valor });

  // O saldo vem do ERP com o cadastro inteiro: SKU sem estoque (quantidade <= 0)
  // não entra na auditoria nem gera erro/aviso — só é contada como ignorada.
  // Roda antes das demais checagens para que uma linha zerada não acuse
  // duplicidade nem custo/preço inválido. Quantidade ilegível segue como erro.
  if (ignorarSemSaldo) {
    const qtdPrevia = normalizarDecimal(
      aplicarMapeamento(campos, cabecalho, mapa).item.quantidade,
      { decimal: separadorDecimal },
    );
    if (qtdPrevia !== null && Number(qtdPrevia) <= 0) {
      return { item: null, ocorrencias, ignorada: true };
    }
  }

  if (campos.length < cabecalho.length) {
    registrar(
      CODIGOS.COLUNAS_A_MENOS,
      `A linha tem ${campos.length} coluna(s), o cabeçalho tem ${cabecalho.length}.`,
      SEVERIDADE.AVISO,
    );
  }

  const { item, extras } = aplicarMapeamento(campos, cabecalho, mapa);

  // --- código do produto ---------------------------------------------------
  // Mesma normalização da importação de SKUs e da bipagem
  // (`utils/normalizacaoPlanilha.js`) — é o que faz o SKU casar dos três lados.
  const normalizado = normalizarCodigoProduto(item.codigo_produto);
  // Saldo com o EAN na coluna do código: mesma regra da importação de SKUs.
  const eanNoCodigo = eanDoCodigoDeProduto(normalizado.codigo);
  // SKU code: com o EAN na coluna do código (export do ERP), a SKU embutida nele
  // vira o código da linha. Primeiro o prefixo cadastrado na loja; sem ele, os 5
  // dígitos de referência antes do verificador. O EAN segue como código de barras.
  const skuDoCodigo = eanNoCodigo
    ? (skuDoEan(eanNoCodigo, prefixosEan) ?? skuCodeDoEan(eanNoCodigo))
    : null;
  const codigo = skuDoCodigo ?? eanNoCodigo ?? normalizado.codigo;
  if (normalizado.erro) {
    const codigoErro = {
      VAZIO: CODIGOS.CODIGO_VAZIO,
      NOTACAO_CIENTIFICA: CODIGOS.CODIGO_NOTACAO_CIENTIFICA,
      LONGO_DEMAIS: CODIGOS.CODIGO_MUITO_LONGO,
    }[normalizado.erro];
    registrar(codigoErro, normalizado.mensagem, SEVERIDADE.ERRO, 'codigo_produto', codigo || undefined);
    return { item: null, ocorrencias };
  }
  if (codigosVistos?.has(codigo)) {
    registrar(
      CODIGOS.CODIGO_DUPLICADO,
      `O código ${codigo} aparece mais de uma vez no arquivo.`,
      SEVERIDADE.ERRO,
      'codigo_produto',
      codigo,
    );
    return { item: null, ocorrencias };
  }
  codigosVistos?.add(codigo);

  // --- quantidade ----------------------------------------------------------
  const quantidadeBruta = item.quantidade;
  const quantidade = normalizarDecimal(quantidadeBruta, { decimal: separadorDecimal });

  if (quantidade === null && formatoNumericoAmbiguo(quantidadeBruta, { decimal: separadorDecimal })) {
    registrarFormatoAmbiguo(registrar, 'Quantidade', 'quantidade', quantidadeBruta, separadorDecimal);
    return { item: null, ocorrencias };
  }
  if (quantidade === null) {
    registrar(
      CODIGOS.QTD_INVALIDA,
      `Quantidade "${quantidadeBruta ?? ''}" não é um número válido.`,
      SEVERIDADE.ERRO,
      'quantidade',
      quantidadeBruta,
    );
    return { item: null, ocorrencias };
  }
  if (Number(quantidade) < 0) {
    registrar(
      CODIGOS.QTD_NEGATIVA,
      `Quantidade negativa (${quantidade}). Saldo de estoque não pode ser negativo.`,
      SEVERIDADE.ERRO,
      'quantidade',
      quantidadeBruta,
    );
    return { item: null, ocorrencias };
  }
  if (Number(quantidade) === 0 && !permitirQuantidadeZero) {
    registrar(CODIGOS.QTD_ZERO, 'Saldo zerado.', SEVERIDADE.ERRO, 'quantidade', quantidadeBruta);
    return { item: null, ocorrencias };
  }
  // Acima do que a coluna NUMERIC comporta: erro da linha, não 500 na gravação.
  if (excedeQuantidade(quantidade)) {
    registrar(
      CODIGOS.QTD_FORA_DO_LIMITE,
      `Quantidade "${quantidadeBruta ?? ''}" é maior do que o sistema comporta.`,
      SEVERIDADE.ERRO,
      'quantidade',
      quantidadeBruta,
    );
    return { item: null, ocorrencias };
  }

  // --- código de barras (opcional) ----------------------------------------
  // Serve para casar o produto pelo EAN quando o SKU não está no cadastro
  // da loja. EAN ruim não bloqueia: o SKU continua sendo a chave da linha.
  let codigoBarras = null;
  // Número que não é EAN-13 na coluna do código: continua sendo a chave interna, mas também
  // é gravado como código de barras (sem aviso: é o esperado do arquivo do ERP).
  const barrasInformado = String(item.codigo_barras ?? '').trim();
  const barrasDoCodigo = eanNoCodigo ? null : numeroComoCodigoDeBarras(codigo);
  const eanBruto = barrasInformado || eanNoCodigo || barrasDoCodigo || '';
  const implicito = !barrasInformado && !eanNoCodigo;
  if (eanBruto) {
    const interpretado = interpretarCodigoBarras(eanBruto, { aceitarQualquer: true });
    if (interpretado.erro) {
      registrar(
        CODIGOS.EAN_INVALIDO,
        `Código de barras "${eanBruto}" ignorado: ${interpretado.erro}`,
        SEVERIDADE.AVISO,
        'codigo_barras',
        eanBruto,
      );
    } else {
      codigoBarras = interpretado.codigo;
      if (interpretado.aviso && !implicito) {
        registrar(
          CODIGOS.EAN_INVALIDO,
          `Código de barras "${eanBruto}" importado mesmo fora do padrão: ${interpretado.aviso}`,
          SEVERIDADE.AVISO,
          'codigo_barras',
          eanBruto,
        );
      }
    }
  }

  // --- valores -------------------------------------------------------------
  const custo = validarMonetario({
    bruto: item.custo_unitario,
    campo: 'custo_unitario',
    codigoInvalido: CODIGOS.CUSTO_INVALIDO,
    codigoNegativo: CODIGOS.CUSTO_NEGATIVO,
    codigoForaDoLimite: CODIGOS.CUSTO_FORA_DO_LIMITE,
    separadorDecimal,
    registrar,
  });
  if (custo === undefined) return { item: null, ocorrencias };

  const preco = validarMonetario({
    bruto: item.preco_venda,
    campo: 'preco_venda',
    codigoInvalido: CODIGOS.PRECO_INVALIDO,
    codigoNegativo: CODIGOS.PRECO_NEGATIVO,
    codigoForaDoLimite: CODIGOS.PRECO_FORA_DO_LIMITE,
    separadorDecimal,
    registrar,
  });
  if (preco === undefined) return { item: null, ocorrencias };

  // Cada valor cabe na sua coluna, mas quantidade × valor é uma coluna gerada
  // (`valor_total_*`, NUMERIC(18,2)) com teto próprio.
  for (const [valor, campo] of [[custo, 'custo_unitario'], [preco, 'preco_venda']]) {
    if (excedeValorTotal(quantidade, valor)) {
      registrar(
        CODIGOS.VALOR_TOTAL_FORA_DO_LIMITE,
        `Quantidade × ${CAMPOS[campo].rotulo.toLowerCase()} é maior do que o sistema comporta.`,
        SEVERIDADE.ERRO,
        campo,
        item[campo],
      );
      return { item: null, ocorrencias };
    }
  }

  const estoqueMinimo = normalizarDecimal(item.estoque_minimo, { decimal: separadorDecimal });
  const estoqueMaximo = normalizarDecimal(item.estoque_maximo, { decimal: separadorDecimal });
  for (const campo of ['estoque_minimo', 'estoque_maximo']) {
    if (formatoNumericoAmbiguo(item[campo], { decimal: separadorDecimal })) {
      registrarFormatoAmbiguo(registrar, CAMPOS[campo].rotulo, campo, item[campo], separadorDecimal);
      return { item: null, ocorrencias };
    }
  }
  for (const [valor, campo] of [[estoqueMinimo, 'estoque_minimo'], [estoqueMaximo, 'estoque_maximo']]) {
    if (valor !== null && excedeQuantidade(valor)) {
      registrar(
        CODIGOS.ESTOQUE_LIMITE_FORA_DO_LIMITE,
        `${CAMPOS[campo].rotulo} "${item[campo]}" é maior do que o sistema comporta.`,
        SEVERIDADE.ERRO,
        campo,
        item[campo],
      );
      return { item: null, ocorrencias };
    }
  }

  // Custo zerado não impede a auditoria, mas zera o impacto financeiro de
  // qualquer divergência deste item — o gestor precisa saber antes de aprovar.
  if (Number(custo) === 0 && Number(quantidade) > 0) {
    registrar(
      CODIGOS.CUSTO_ZERO,
      'Custo unitário zerado: divergências deste item terão impacto financeiro zero.',
      SEVERIDADE.AVISO,
      'custo_unitario',
      item.custo_unitario,
    );
  }

  return {
    item: {
      linha: numero,
      codigo_produto: codigo,
      codigo_barras: codigoBarras,
      descricao: String(item.descricao ?? '').trim() || null,
      quantidade,
      custo_unitario: custo,
      preco_venda: preco,
      estoque_minimo: estoqueMinimo,
      estoque_maximo: estoqueMaximo,
      dados_extras: Object.keys(extras).length ? extras : null,
    },
    ocorrencias,
  };
}

/**
 * Segunda fase: confronta os itens com o cadastro de produtos.
 * Produz apenas AVISOS — o tratamento do produto desconhecido é decidido pelo
 * parâmetro `importacao.produto_desconhecido` (RN-04).
 */
export function validarContraCadastro(itens, produtosPorCodigo) {
  const ocorrencias = [];

  for (const item of itens) {
    const produto = produtosPorCodigo.get(item.codigo_produto);

    if (!produto) {
      ocorrencias.push({
        linha_numero: item.linha,
        erro_codigo: CODIGOS.PRODUTO_NAO_CADASTRADO,
        mensagem: `Produto ${item.codigo_produto} não está cadastrado.`,
        severidade: SEVERIDADE.AVISO,
        coluna: 'codigo_produto',
        valor_original: item.codigo_produto,
      });
      continue;
    }

    if (
      item.descricao &&
      produto.descricao &&
      item.descricao.trim().toLowerCase() !== produto.descricao.trim().toLowerCase()
    ) {
      ocorrencias.push({
        linha_numero: item.linha,
        erro_codigo: CODIGOS.DESCRICAO_DIVERGENTE,
        mensagem:
          `Descrição no arquivo ("${item.descricao}") difere do cadastro ` +
          `("${produto.descricao}"). O cadastro prevalece.`,
        severidade: SEVERIDADE.AVISO,
        coluna: 'descricao',
        valor_original: item.descricao,
      });
    }
  }

  return ocorrencias;
}

export function resumir(ocorrencias) {
  const erros = ocorrencias.filter((o) => o.severidade === SEVERIDADE.ERRO);
  const avisos = ocorrencias.filter((o) => o.severidade === SEVERIDADE.AVISO);

  const porCodigo = {};
  for (const o of ocorrencias) {
    porCodigo[o.erro_codigo] = (porCodigo[o.erro_codigo] ?? 0) + 1;
  }

  return { total_erros: erros.length, total_avisos: avisos.length, por_codigo: porCodigo };
}

// ---------------------------------------------------------------------------

/**
 * Valor cujo `.`/`,` contradiz o separador escolhido (ex.: "12.5" em modo vírgula, que viraria
 * 125): não é convertido nem adivinhado, a linha vira erro com o valor original e o separador
 * esperado.
 */
function registrarFormatoAmbiguo(registrar, rotulo, campo, bruto, separadorDecimal) {
  const esperado = separadorDecimal === '.' ? 'ponto (.)' : 'vírgula (,)';
  const milhar = separadorDecimal === '.' ? 'vírgula (,)' : 'ponto (.)';
  registrar(
    CODIGOS.NUMERO_FORMATO_AMBIGUO,
    `${rotulo} "${bruto}" não segue o separador decimal escolhido: o esperado é ${esperado} `
      + `para decimais e ${milhar} só para milhar, em grupos de 3 dígitos. `
      + 'Corrija o valor no arquivo ou escolha o outro separador.',
    SEVERIDADE.ERRO,
    campo,
    bruto,
  );
}

/**
 * Cada linha cabe, mas a SOMA do saldo pode não caber nas colunas agregadas do snapshot
 * (quantidade, valor de custo, valor de venda). Recusa na importação, com o motivo, em vez de
 * estourar (500) ao congelar o snapshot ou apurar o resultado. Vale para o arquivo e para o ERP.
 */
export function garantirTotaisDoSaldo(itens) {
  const excedem = totaisDoSaldoQueExcedem(itens);
  if (!excedem.length) return;
  const rotulos = { quantidade: 'quantidade', valor_custo: 'valor de custo', valor_venda: 'valor de venda' };
  throw new RegraNegocioError(
    'SALDO_TOTAL_FORA_DO_LIMITE',
    `A soma do saldo (${excedem.map((e) => rotulos[e]).join(', ')}) é maior do que o sistema comporta. `
      + 'Confira as colunas de quantidade, custo e preço do arquivo.',
    { totais_fora_do_limite: excedem },
  );
}

function validarMonetario({
  bruto, campo, codigoInvalido, codigoNegativo, codigoForaDoLimite, separadorDecimal, registrar,
}) {
  // Coluna ausente ou vazia é legítima: custo e preço são opcionais.
  if (bruto === undefined || String(bruto).trim() === '') return '0';

  const valor = normalizarDecimal(bruto, { decimal: separadorDecimal });
  if (valor === null && formatoNumericoAmbiguo(bruto, { decimal: separadorDecimal })) {
    registrarFormatoAmbiguo(registrar, CAMPOS[campo].rotulo, campo, bruto, separadorDecimal);
    return undefined;
  }
  if (valor === null) {
    registrar(
      codigoInvalido,
      `${CAMPOS[campo].rotulo} "${bruto}" não é um número válido.`,
      SEVERIDADE.ERRO,
      campo,
      bruto,
    );
    return undefined;
  }
  if (Number(valor) < 0) {
    registrar(
      codigoNegativo,
      `${CAMPOS[campo].rotulo} negativo (${valor}).`,
      SEVERIDADE.ERRO,
      campo,
      bruto,
    );
    return undefined;
  }
  if (excedePrecoUnitario(valor)) {
    registrar(
      codigoForaDoLimite,
      `${CAMPOS[campo].rotulo} "${bruto}" é maior do que o sistema comporta.`,
      SEVERIDADE.ERRO,
      campo,
      bruto,
    );
    return undefined;
  }
  return valor;
}

export default {
  validarLinha, validarContraCadastro, garantirTotaisDoSaldo, resumir, SEVERIDADE, CODIGOS,
};
