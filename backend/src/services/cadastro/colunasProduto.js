import { normalizarNome } from '../importacao/mapeamentoService.js';
import { SINONIMOS } from '../importacao/planilhaPadrao.js';
import { eanDoCodigoDeProduto, interpretarCodigoBarras, numeroComoCodigoDeBarras } from '../../utils/codigoBarras.js';
import { normalizarCodigoProduto } from '../../utils/normalizacaoPlanilha.js';
import { formatoNumericoAmbiguo, normalizarDecimal } from '../../utils/numero.js';

/**
 * Colunas aceitas na importação de SKUs e a validação de cada linha.
 *
 * Diferença deliberada em relação à importação de SALDO (`services/importacao/`):
 * lá existe uma TELA de mapeamento, porque o arquivo vem do ERP e o sistema
 * não pode depender dos nomes de coluna dele (RN-01). Aqui o arquivo é o
 * MODELO que o próprio sistema oferece para baixar — o cabeçalho é conhecido,
 * e pedir mapeamento a cada importação de catálogo seria burocracia sem
 * ganho. Os sinônimos (os MESMOS da importação de saldo, em
 * `importacao/planilhaPadrao.js`) cobrem o caso de a pessoa montar a planilha
 * à mão em vez de partir do modelo — e o modelo é um só para as duas.
 *
 * `quantidade`/`estoque` NÃO estão aqui, e isso é uma decisão de modelo de
 * dados, não um esquecimento: saldo não é atributo de produto neste sistema.
 * Ele pertence ao snapshot de UMA auditoria (`auditoria_snapshot_itens`), com
 * versão e hash, porque é prova do estoque teórico daquele momento. Guardar
 * um "estoque atual" solto em `produtos` criaria um segundo número sem dono,
 * sempre desatualizado. Por isso essas colunas são reconhecidas só para
 * AVISAR onde o saldo deve ser importado, em vez de sumirem em silêncio.
 */

const LIMITE = {
  codigo_produto: 50,
  descricao: 255,
  descricao_reduzida: 60,
  unidade_medida: 10,
  categoria: 100,
  subcategoria: 100,
  fabricante: 100,
};

export const CAMPOS = Object.freeze({
  codigo_produto: {
    rotulo: 'SKU',
    obrigatorio: true,
    exemplo: '10001',
    sinonimos: SINONIMOS.sku,
  },
  descricao: {
    rotulo: 'Nome do produto',
    obrigatorio: true,
    exemplo: 'Perfume Amadeirado 100ml',
    sinonimos: SINONIMOS.descricao,
  },
  codigo_barras: {
    rotulo: 'EAN/GTIN',
    obrigatorio: false,
    exemplo: '7890000000017',
    sinonimos: SINONIMOS.ean,
  },
  categoria: {
    rotulo: 'Categoria',
    obrigatorio: false,
    exemplo: 'Perfumaria',
    // "linha" saiu: em planilha de perfumaria é linha de produto (a coleção),
    // não a categoria.
    sinonimos: SINONIMOS.categoria,
  },
  unidade_medida: {
    rotulo: 'Unidade',
    obrigatorio: false,
    exemplo: 'UN',
    padrao: 'UN',
    sinonimos: SINONIMOS.unidade,
  },
  subcategoria: {
    rotulo: 'Subcategoria',
    obrigatorio: false,
    exemplo: 'Masculino',
    sinonimos: ['subcategoria', 'subgrupo', 'subsecao', 'familia'],
  },
  fabricante: {
    rotulo: 'Fabricante',
    obrigatorio: false,
    exemplo: 'Fabricante Exemplo',
    sinonimos: ['fabricante', 'marca', 'fornecedor', 'fabricantemarca'],
  },
  descricao_reduzida: {
    rotulo: 'Descrição reduzida',
    obrigatorio: false,
    exemplo: 'Perf Amad 100ml',
    sinonimos: ['descricaoreduzida', 'descricaocurta', 'reduzida', 'abreviacao'],
  },
  marcado_critico: {
    rotulo: 'Crítico',
    obrigatorio: false,
    booleano: true,
    exemplo: 'NAO',
    sinonimos: ['critico', 'produtocritico', 'marcadocritico', 'itemcritico'],
  },
  ativo: {
    rotulo: 'Ativo',
    obrigatorio: false,
    booleano: true,
    exemplo: 'SIM',
    padrao: true,
    sinonimos: ['ativo', 'situacao', 'status', 'produtoativo'],
  },
});

export const CAMPOS_OBRIGATORIOS = Object.entries(CAMPOS)
  .filter(([, def]) => def.obrigatorio)
  .map(([campo]) => campo);

/**
 * Colunas de SALDO. Não são campos de produto (ver o cabeçalho deste
 * arquivo); reconhecê-las serve só para dizer à pessoa onde o saldo entra.
 */
const COLUNAS_DE_SALDO = [...SINONIMOS.saldo, ...SINONIMOS.custo, ...SINONIMOS.preco];

export const SEVERIDADE = Object.freeze({ ERRO: 'ERRO', AVISO: 'AVISO' });

export const SITUACAO = Object.freeze({
  NOVO: 'NOVO',
  // SKU que a importação de SALDO criou provisório (inativo, só código e
  // descrição): a linha completa o cadastro em vez de ser ignorada.
  COMPLETAR: 'COMPLETAR',
  /** SKU já cadastrado que ainda não tem este EAN: só o código de barras entra. */
  VINCULAR_EAN: 'VINCULAR_EAN',
  EXISTENTE: 'EXISTENTE',
  ERRO: 'ERRO',
});

export const CODIGOS = Object.freeze({
  SKU_VAZIO: 'SKU_VAZIO',
  SKU_DUPLICADO_ARQUIVO: 'SKU_DUPLICADO_ARQUIVO',
  SKU_JA_EXISTE: 'SKU_JA_EXISTE',
  SKU_COMPLETA_PROVISORIO: 'SKU_COMPLETA_PROVISORIO',
  SKU_NOTACAO_CIENTIFICA: 'SKU_NOTACAO_CIENTIFICA',
  DESCRICAO_VAZIA: 'DESCRICAO_VAZIA',
  EAN_INVALIDO: 'EAN_INVALIDO',
  EAN_DUPLICADO_ARQUIVO: 'EAN_DUPLICADO_ARQUIVO',
  EAN_EM_USO: 'EAN_EM_USO',
  VALOR_LONGO_DEMAIS: 'VALOR_LONGO_DEMAIS',
  BOOLEANO_INVALIDO: 'BOOLEANO_INVALIDO',
  LINHA_INCOMPLETA: 'LINHA_INCOMPLETA',
});

/**
 * Casa o cabeçalho do arquivo com os campos do sistema.
 *
 * @returns {{ mapa: Map<number,string>, faltando: string[], ignoradas: string[], colunas_de_saldo: string[] }}
 */
export function resolverColunas(cabecalho) {
  const mapa = new Map(); // índice da coluna no arquivo → campo do sistema
  const usados = new Set();
  const ignoradas = [];
  const colunasDeSaldo = [];
  let indiceEstoque = null;

  cabecalho.forEach((coluna, indice) => {
    const normalizada = normalizarNome(coluna);
    if (!normalizada) return;

    // Só para FILTRAR linhas ("somente com estoque"): o saldo continua não sendo atributo
    // de produto e nunca é gravado aqui.
    if (indiceEstoque === null && SINONIMOS.saldo.includes(normalizada)) indiceEstoque = indice;

    const encontrado = Object.entries(CAMPOS).find(
      ([campo, def]) => !usados.has(campo) && def.sinonimos.includes(normalizada),
    );

    if (encontrado) {
      mapa.set(indice, encontrado[0]);
      usados.add(encontrado[0]);
      return;
    }

    if (COLUNAS_DE_SALDO.includes(normalizada)) colunasDeSaldo.push(coluna);
    else ignoradas.push(coluna);
  });

  return {
    mapa,
    faltando: CAMPOS_OBRIGATORIOS.filter((campo) => !usados.has(campo)),
    ignoradas,
    colunas_de_saldo: colunasDeSaldo,
    indice_estoque: indiceEstoque,
  };
}

/**
 * Saldo da linha, só para decidir se o produto "existe fisicamente" na loja.
 * `null` = coluna ausente ou célula vazia/ilegível (tratado como sem estoque).
 * Qualquer valor diferente de zero conta — inclusive negativo: saldo negativo é
 * divergência de ERP que a auditoria existe para olhar, não ausência de produto.
 */
export function estoqueDaLinha(campos, indice) {
  if (indice === null || indice === undefined) return null;
  const decimal = normalizarDecimal(campos[indice], { decimal: ',' });
  // Valor com `.`/`,` fora do padrão ("12.5") não vira número, mas também não é "sem estoque":
  // aqui só importa zero ou não zero, e um dígito de 1 a 9 já diz que existe saldo.
  if (decimal === null) return formatoNumericoAmbiguo(campos[indice], { decimal: ',' }) ? Number(/[1-9]/.test(campos[indice])) : null;
  const numero = Number(decimal);
  return Number.isFinite(numero) ? numero : null;
}

// "a"/"i" (Ativo/Inativo) é como o ERP exporta a coluna de situação.
const VERDADEIROS = ['sim', 's', 'true', 'verdadeiro', '1', 'x', 'ativo', 'a', 'y', 'yes'];
const FALSOS = ['nao', 'n', 'false', 'falso', '0', 'inativo', 'i', 'no'];

export function interpretarBooleano(valor) {
  const texto = normalizarNome(valor);
  if (!texto) return { vazio: true };
  if (VERDADEIROS.includes(texto)) return { valor: true };
  if (FALSOS.includes(texto)) return { valor: false };
  return { erro: true };
}

/**
 * Valida e converte UMA linha do arquivo.
 *
 * Recebe os acumuladores (`skusVistos`, `eansVistos`) porque duplicidade
 * DENTRO do arquivo só existe entre linhas — validar a linha isolada nunca
 * enxergaria isso. São Map (não Set) para que a mensagem consiga citar em
 * qual linha o código apareceu antes; sem isso, "duplicado" manda a pessoa
 * procurar o par à mão numa planilha de milhares de linhas.
 *
 * Sempre devolve a linha, mesmo com erro — a prévia precisa mostrar a linha
 * ruim. Quem decide o que gravar é o service, não este módulo.
 */
export function validarLinha({ campos, cabecalho, colunas, numero, skusVistos, eansVistos }) {
  const mensagens = [];
  const registrar = (codigo, mensagem, severidade = SEVERIDADE.ERRO, coluna = null) =>
    mensagens.push({ codigo, mensagem, severidade, coluna });

  if (campos.length < cabecalho.length) {
    registrar(
      CODIGOS.LINHA_INCOMPLETA,
      `A linha tem ${campos.length} coluna(s) e o cabeçalho tem ${cabecalho.length}. `
        + 'Os campos que faltam ficam em branco.',
      SEVERIDADE.AVISO,
    );
  }

  const bruto = {};
  for (const [indice, campo] of colunas.mapa) {
    bruto[campo] = String(campos[indice] ?? '').trim();
  }
  if (bruto.categoria) bruto.categoria = limparCategoria(bruto.categoria);

  const produto = {};
  // Mesma normalização do saldo e da bipagem (`utils/normalizacaoPlanilha.js`).
  const codigoLido = normalizarCodigoProduto(bruto.codigo_produto).codigo;
  // Planilha que traz o EAN na coluna do código: o produto fica com os 13
  // dígitos, como SKU e como código de barras, sem depender de prefixo na loja.
  const eanNoCodigo = eanDoCodigoDeProduto(codigoLido);
  const sku = eanNoCodigo ?? codigoLido;
  const descricao = bruto.descricao ?? '';
  // Número que não é EAN-13: segue como SKU (chave) e também vira código de barras.
  const barrasDoCodigo = eanNoCodigo ? null : numeroComoCodigoDeBarras(codigoLido);
  const eanBruto = bruto.codigo_barras || eanNoCodigo || barrasDoCodigo || '';
  const silencioso = !bruto.codigo_barras && !eanNoCodigo;

  validarChave({ valor: sku, campo: 'codigo_produto', numero, vistos: skusVistos, produto, registrar });
  validarObrigatorioTexto({ valor: descricao, campo: 'descricao', produto, registrar });
  validarOpcionais({ bruto, produto, registrar });
  validarBooleanos({ bruto, produto, registrar });
  const codigoBarras = validarEan({ valor: eanBruto, numero, vistos: eansVistos, registrar, silencioso });

  const temErro = mensagens.some((m) => m.severidade === SEVERIDADE.ERRO);

  return {
    linha_numero: numero,
    codigo_produto: sku || null,
    // Como o mesmo produto pode ter entrado antes de esta regra existir.
    sku_com_zero: eanNoCodigo ? `0${eanNoCodigo}` : null,
    descricao: descricao || null,
    codigo_barras: codigoBarras?.codigo ?? (eanBruto || null),
    categoria: produto.categoria ?? null,
    situacao: temErro ? SITUACAO.ERRO : SITUACAO.NOVO,
    mensagens,
    // Só o que vai para o INSERT; nulo quando a linha não é aproveitável.
    produto: temErro ? null : { ...produto, codigo_barras: codigoBarras },
  };
}

// --- validação por campo -----------------------------------------------------
//
// Cada bloco vive numa função própria porque `validarLinha` inteira era um
// único corpo de ~90 linhas: mexer na regra de EAN obrigava a ler a de SKU.
// Todas escrevem em `produto` e acumulam em `registrar` — o efeito colateral é
// deliberado e local a este módulo.

function excedeLimite({ valor, campo, registrar }) {
  if (valor.length <= LIMITE[campo]) return false;
  registrar(
    CODIGOS.VALOR_LONGO_DEMAIS,
    `"${CAMPOS[campo].rotulo}" tem ${valor.length} caracteres; o limite é ${LIMITE[campo]}.`,
    SEVERIDADE.ERRO,
    campo,
  );
  return true;
}

/** Campo obrigatório que também precisa ser único no arquivo (o SKU). */
function validarChave({ valor, campo, numero, vistos, produto, registrar }) {
  if (!valor) {
    registrar(CODIGOS.SKU_VAZIO, `${CAMPOS[campo].rotulo} vazio.`, SEVERIDADE.ERRO, campo);
    return;
  }
  const normalizado = normalizarCodigoProduto(valor);
  if (normalizado.erro === 'NOTACAO_CIENTIFICA') {
    registrar(CODIGOS.SKU_NOTACAO_CIENTIFICA, normalizado.mensagem, SEVERIDADE.ERRO, campo);
    return;
  }
  if (excedeLimite({ valor, campo, registrar })) return;

  if (vistos.has(valor)) {
    registrar(
      CODIGOS.SKU_DUPLICADO_ARQUIVO,
      `O SKU ${valor} aparece mais de uma vez no arquivo `
        + `(a primeira foi na linha ${vistos.get(valor)}).`,
      SEVERIDADE.ERRO,
      campo,
    );
    return;
  }

  vistos.set(valor, numero);
  produto[campo] = valor;
}

function validarObrigatorioTexto({ valor, campo, produto, registrar }) {
  if (!valor) {
    registrar(CODIGOS.DESCRICAO_VAZIA, `${CAMPOS[campo].rotulo} vazio.`, SEVERIDADE.ERRO, campo);
    return;
  }
  if (excedeLimite({ valor, campo, registrar })) return;
  produto[campo] = valor;
}

const TEXTOS_OPCIONAIS = ['descricao_reduzida', 'unidade_medida', 'categoria',
  'subcategoria', 'fabricante'];

function validarOpcionais({ bruto, produto, registrar }) {
  for (const campo of TEXTOS_OPCIONAIS) {
    const valor = bruto[campo] ?? '';
    if (!valor || excedeLimite({ valor, campo, registrar })) continue;
    produto[campo] = campo === 'unidade_medida' ? valor.toUpperCase() : valor;
  }
}

function validarBooleanos({ bruto, produto, registrar }) {
  for (const campo of ['marcado_critico', 'ativo']) {
    const interpretado = interpretarBooleano(bruto[campo]);
    if (interpretado.vazio) continue;
    if (interpretado.erro) {
      registrar(
        CODIGOS.BOOLEANO_INVALIDO,
        `"${bruto[campo]}" não é SIM nem NÃO em "${CAMPOS[campo].rotulo}".`,
        SEVERIDADE.ERRO,
        campo,
      );
      continue;
    }
    produto[campo] = interpretado.valor;
  }
}

/** @returns {{ codigo: string, tipo: string } | null} */
function validarEan({ valor, numero, vistos, registrar, silencioso = false }) {
  if (!valor) return null;

  const interpretado = interpretarCodigoBarras(valor, { aceitarQualquer: true });
  if (interpretado.erro) {
    registrar(
      CODIGOS.EAN_INVALIDO,
      `Código de barras "${valor}" inválido. ${interpretado.erro}`,
      SEVERIDADE.ERRO,
      'codigo_barras',
    );
    return null;
  }

  if (interpretado.aviso && !silencioso) {
    registrar(
      CODIGOS.EAN_INVALIDO,
      `Código de barras "${valor}" importado mesmo fora do padrão: ${interpretado.aviso}`,
      SEVERIDADE.AVISO,
      'codigo_barras',
    );
  }

  if (vistos.has(interpretado.codigo)) {
    registrar(
      CODIGOS.EAN_DUPLICADO_ARQUIVO,
      `O código de barras ${interpretado.codigo} aparece mais de uma vez no arquivo `
        + `(a primeira foi na linha ${vistos.get(interpretado.codigo)}).`,
      SEVERIDADE.ERRO,
      'codigo_barras',
    );
    return null;
  }

  vistos.set(interpretado.codigo, numero);
  return interpretado;
}

/**
 * A seção do relatório do ERP vem como "Seção: 3 - PERFUMARIA": fica só o nome. "SEM SECAO"
 * e as seções desativadas não são categoria: viram vazio. O nome sai sempre em maiúsculas, como
 * o ERP manda, para que "Perfumaria" e "PERFUMARIA" não virem duas categorias.
 */
export function limparCategoria(valor) {
  const texto = String(valor ?? '').trim();
  const secao = texto.match(/^se[cç][aã]o\s*:\s*\d+\s*-\s*(.+)$/i);
  const nome = (secao ? secao[1] : texto).trim().replace(/\s+/g, ' ');
  // Seção desativada no ERP ("DESATIVADA", "Desativ.", "GIFTS (DESATIVADO)") não é categoria.
  if (/^sem\s+se[cç][aã]o$/i.test(nome) || /desativ/i.test(nome)) return '';
  return nome.toLocaleUpperCase('pt-BR');
}

/** Aplica os padrões do sistema ao que o arquivo não trouxe. */
export function comPadroes(produto) {
  return {
    ...produto,
    unidade_medida: produto.unidade_medida || CAMPOS.unidade_medida.padrao,
    ativo: produto.ativo ?? CAMPOS.ativo.padrao,
    marcado_critico: produto.marcado_critico ?? false,
  };
}

export default {
  estoqueDaLinha,
  CAMPOS,
  CAMPOS_OBRIGATORIOS,
  CODIGOS,
  SEVERIDADE,
  SITUACAO,
  resolverColunas,
  interpretarBooleano,
  validarLinha,
  comPadroes,
};
