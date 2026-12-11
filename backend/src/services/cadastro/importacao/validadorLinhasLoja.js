import cadastrosBasicosRepo from '../../../repositories/cadastrosBasicos.repository.js';
import { query } from '../../../config/database.js';
import { CAMPOS, CODIGOS, SEVERIDADE, SITUACAO } from './colunasLoja.js';
import { casarUnico } from '../../importacao/casarTextoLivre.js';
import { cnpjValido, apenasDigitos } from '../../../utils/cnpj.js';
import { siglaUf } from '../../../utils/uf.js';
import { TETO_TEXTO_LIVRE } from '../../../validators/comum.schema.js';
import { CAMPOS_TEXTO, CAMPOS_BOOLEANOS, CAMPOS_COORDENADA } from '../../../utils/camposExtrasLoja.js';

const LIMITE = { codigo_loja: 20, nome_loja: 150, nome_fantasia: 150, cidade: 100, endereco: 200, observacoes: TETO_TEXTO_LIVRE };

const TIPOS_LOJA_VALIDOS = ['PROPRIA', 'FRANQUIA', 'QUIOSQUE', 'CD', 'OUTRO'];
const STATUS_VALIDOS = ['ATIVA', 'INATIVA', 'EM_IMPLANTACAO', 'ENCERRADA'];

/**
 * Valida e resolve TODAS as linhas de uma importação de lojas, contra o
 * arquivo e contra o banco. Função pura de orquestração + consultas em lote —
 * usada tanto por `analisar` (prévia) quanto por `confirmar` (revalidação
 * total: "não confiar no preview").
 *
 * Mesmo pipeline de `usuario/importacao/validadorLinhas.js`:
 *   1. validação campo a campo (arquivo, sem banco);
 *   2. resolução de Regional/Marca por texto livre (nunca adivinhação);
 *   3. confronto em lote com o banco (duplicidade e situação final).
 *
 * @param {Array<{numero:number, campos:object}>} linhasBrutas  já com o
 *   mapeamento de colunas aplicado (ver importacaoLojaService)
 * @returns {Promise<Array>} uma entrada por linha, sempre — mesmo com erro.
 */
export async function validarLinhas(linhasBrutas) {
  const codigosVistos = new Map();
  const cnpjsVistos = new Map();

  const linhas = linhasBrutas.map((linha) =>
    validarLinhaIndividual(linha, { codigosVistos, cnpjsVistos }));

  await resolverRegionalMarca(linhas);
  await confrontarComBanco(linhas);

  return linhas;
}

// ---------------------------------------------------------------------------
// Validação individual (arquivo, sem banco)
// ---------------------------------------------------------------------------

function validarLinhaIndividual({ numero, campos }, { codigosVistos, cnpjsVistos }) {
  const mensagens = [];
  const registrar = (codigo, mensagem, severidade = SEVERIDADE.ERRO, coluna = null) =>
    mensagens.push({ codigo, mensagem, severidade, coluna });

  const bruto = {
    codigo_loja: String(campos.codigo_loja ?? '').trim().toUpperCase(),
    nome_loja: String(campos.nome_loja ?? '').trim(),
    nome_fantasia: String(campos.nome_fantasia ?? '').trim(),
    cnpj: String(campos.cnpj ?? '').trim(),
    regional: String(campos.regional ?? '').trim(),
    marca: String(campos.marca ?? '').trim(),
    estado: String(campos.estado ?? '').trim(),
    cidade: String(campos.cidade ?? '').trim(),
    endereco: String(campos.endereco ?? '').trim(),
    cep: String(campos.cep ?? '').trim(),
    tipo_loja: String(campos.tipo_loja ?? '').trim().toUpperCase(),
    status: String(campos.status ?? '').trim().toUpperCase(),
    timezone: String(campos.timezone ?? '').trim(),
    observacoes: String(campos.observacoes ?? '').trim(),
  };

  // Exigências de CADASTRO: só valem se o código ainda não existe — uma linha
  // que atualiza loja existente não precisa repetir nome, UF e responsável.
  // Quem decide é `confrontarComBanco`, que é quem sabe se o código existe.
  const pendenciasCriacao = [];
  const exigirAoCriar = (codigo, mensagem, coluna) =>
    pendenciasCriacao.push({ codigo, mensagem, severidade: SEVERIDADE.ERRO, coluna, valor: null });

  validarCodigoLoja(bruto.codigo_loja, { numero, codigosVistos, registrar });
  if (!bruto.nome_loja) {
    exigirAoCriar(CODIGOS.NOME_LOJA_VAZIO, 'Nome da loja vazio.', 'nome_loja');
  } else {
    excedeLimite({ valor: bruto.nome_loja, campo: 'nome_loja', registrar });
  }
  excedeLimite({ valor: bruto.nome_fantasia, campo: 'nome_fantasia', registrar });
  excedeLimite({ valor: bruto.endereco, campo: 'endereco', registrar });
  // Mesmo teto do cadastro (RN de 2000): a linha longa vira ERRO aqui, no preview e na revalidação.
  excedeLimite({ valor: bruto.observacoes, campo: 'observacoes', registrar });

  // Cidade é opcional: vazia é aceita; informada, respeita o limite de tamanho.
  excedeLimite({ valor: bruto.cidade, campo: 'cidade', registrar });

  // Responsável da loja é opcional desde 01/12/2026: vazio é aceito, inclusive para loja nova.

  const estadoNormalizado = siglaUf(bruto.estado);
  if (!bruto.estado) {
    exigirAoCriar(CODIGOS.ESTADO_VAZIO, 'UF obrigatória não informada.', 'estado');
  } else if (!estadoNormalizado) {
    pendenciasCriacao.push({
      codigo: CODIGOS.ESTADO_INVALIDO, mensagem: `"${bruto.estado}" não é uma UF válida.`,
      severidade: SEVERIDADE.ERRO, coluna: 'estado', valor: bruto.estado,
    });
  }

  const cnpjNormalizado = validarCnpj(bruto.cnpj, { numero, cnpjsVistos, registrar });
  const cepNormalizado = validarCep(bruto.cep, registrar);
  const tipoLojaNormalizado = validarTipoLoja(bruto.tipo_loja, registrar);
  const statusNormalizado = validarStatus(bruto.status, registrar)
    ?? statusPorAtivo(campos.ativo, registrar);
  const extras = lerExtras(campos, registrar);

  const temErroCampo = mensagens.some((m) => m.severidade === SEVERIDADE.ERRO);

  return {
    linha_numero: numero,
    codigo_loja: bruto.codigo_loja || null,
    nome_loja: bruto.nome_loja || null,
    nome_fantasia: bruto.nome_fantasia || null,
    cnpj: cnpjNormalizado,
    regional_original: bruto.regional || null,
    marca_original: bruto.marca || null,
    estado: estadoNormalizado,
    cidade: bruto.cidade || null,
    endereco: bruto.endereco || null,
    cep: cepNormalizado,
    tipo_loja: tipoLojaNormalizado,
    status: statusNormalizado,
    timezone: bruto.timezone || null,
    observacoes: bruto.observacoes || null,
    ...extras,
    regional_id: null,
    marca_id: null,
    existente_id: null,
    pendencias_criacao: pendenciasCriacao,
    situacao: temErroCampo ? SITUACAO.ERRO : null, // situação final decidida ao fim do pipeline
    mensagens,
    editada: false,
  };
}

// ---------------------------------------------------------------------------
// Campos comerciais / PDV
// ---------------------------------------------------------------------------

const VERDADEIRO = new Set(['true', 'sim', 's', '1', 'verdadeiro', 'yes', 'y', 'x']);
const FALSO = new Set(['false', 'nao', 'não', 'n', '0', 'falso', 'no']);

/** sim/não em qualquer grafia comum; vazio = não informado; o resto é aviso e fica de fora. */
function lerBooleano(valor, campo, registrar) {
  if (valor === true || valor === false) return valor;
  const texto = String(valor ?? '').trim().toLowerCase();
  if (!texto) return null;
  if (VERDADEIRO.has(texto)) return true;
  if (FALSO.has(texto)) return false;
  registrar(CODIGOS.VALOR_INVALIDO_IGNORADO,
    `"${valor}" não é sim/não em "${CAMPOS[campo].rotulo}"; o valor foi ignorado.`, SEVERIDADE.AVISO, campo);
  return null;
}

function lerCoordenada(valor, campo, limite, registrar) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return null;
  const numero = typeof valor === 'number' ? valor : Number(String(valor).trim().replace(',', '.'));
  if (!Number.isFinite(numero) || Math.abs(numero) > limite) {
    registrar(CODIGOS.VALOR_INVALIDO_IGNORADO,
      `"${valor}" não é uma ${CAMPOS[campo].rotulo.toLowerCase()} válida; o valor foi ignorado.`, SEVERIDADE.AVISO, campo);
    return null;
  }
  return numero;
}

function lerExtras(campos, registrar) {
  const saida = {};
  for (const [campo, limite] of Object.entries(CAMPOS_TEXTO)) {
    let valor = String(campos[campo] ?? '').trim();
    if (campo === 'email' || campo === 'novo_email') valor = valor.toLowerCase();
    if (valor.length > limite) {
      registrar(CODIGOS.VALOR_LONGO_DEMAIS,
        `"${CAMPOS[campo].rotulo}" tem ${valor.length} caracteres; o limite é ${limite}.`, SEVERIDADE.ERRO, campo);
      valor = '';
    }
    saida[campo] = valor || null;
  }
  for (const campo of CAMPOS_BOOLEANOS) saida[campo] = lerBooleano(campos[campo], campo, registrar);
  for (const [campo, limite] of Object.entries(CAMPOS_COORDENADA)) {
    saida[campo] = lerCoordenada(campos[campo], campo, limite, registrar);
  }
  return saida;
}

/** Coluna "ativo" (sim/não) vira status quando a planilha não traz o status em si. */
function statusPorAtivo(valor, registrar) {
  const ativo = lerBooleano(valor, 'ativo', registrar);
  if (ativo === null) return null;
  return ativo ? 'ATIVA' : 'INATIVA';
}

function excedeLimite({ valor, campo, registrar }) {
  const limite = LIMITE[campo];
  if (!valor || !limite || valor.length <= limite) return false;
  registrar(
    CODIGOS.VALOR_LONGO_DEMAIS,
    `"${CAMPOS[campo].rotulo}" tem ${valor.length} caracteres; o limite é ${limite}.`,
    SEVERIDADE.ERRO,
    campo,
  );
  return true;
}

function validarCodigoLoja(codigo, { numero, codigosVistos, registrar }) {
  if (!codigo) {
    registrar(CODIGOS.CODIGO_LOJA_VAZIO, 'Código da loja vazio.', SEVERIDADE.ERRO, 'codigo_loja');
    return;
  }
  if (excedeLimite({ valor: codigo, campo: 'codigo_loja', registrar })) return;
  if (codigosVistos.has(codigo)) {
    registrar(
      CODIGOS.CODIGO_LOJA_DUPLICADO_ARQUIVO,
      `O código ${codigo} aparece mais de uma vez na planilha `
        + `(a primeira foi na linha ${codigosVistos.get(codigo)}).`,
      SEVERIDADE.ERRO,
      'codigo_loja',
    );
    return;
  }
  codigosVistos.set(codigo, numero);
}

function validarCnpj(bruto, { numero, cnpjsVistos, registrar }) {
  // Opcional: vazio é aceito. Informado, tem que ser válido e único.
  if (!bruto) return null;
  if (!cnpjValido(bruto)) {
    registrar(CODIGOS.CNPJ_INVALIDO, `"${bruto}" não é um CNPJ válido.`, SEVERIDADE.ERRO, 'cnpj');
    return null;
  }
  const normalizado = apenasDigitos(bruto);
  if (cnpjsVistos.has(normalizado)) {
    registrar(
      CODIGOS.CNPJ_DUPLICADO_ARQUIVO,
      `Este CNPJ aparece mais de uma vez na planilha `
        + `(a primeira foi na linha ${cnpjsVistos.get(normalizado)}).`,
      SEVERIDADE.ERRO,
      'cnpj',
    );
    return null;
  }
  cnpjsVistos.set(normalizado, numero);
  return normalizado;
}

function validarCep(bruto, registrar) {
  if (!bruto) return null;
  const digitos = apenasDigitos(bruto);
  if (digitos.length !== 8) {
    registrar(CODIGOS.CEP_INVALIDO, `"${bruto}" não é um CEP válido (precisa ter 8 dígitos).`, SEVERIDADE.ERRO, 'cep');
    return null;
  }
  return digitos;
}

function validarTipoLoja(bruto, registrar) {
  if (!bruto) return null;
  if (!TIPOS_LOJA_VALIDOS.includes(bruto)) {
    registrar(
      CODIGOS.TIPO_LOJA_INVALIDO,
      `"${bruto}" não é um tipo de loja reconhecido. Use um de: ${TIPOS_LOJA_VALIDOS.join(', ')}.`,
      SEVERIDADE.ERRO,
      'tipo_loja',
    );
    return null;
  }
  return bruto;
}

function validarStatus(bruto, registrar) {
  if (!bruto) return null;
  if (!STATUS_VALIDOS.includes(bruto)) {
    registrar(
      CODIGOS.STATUS_INVALIDO,
      `"${bruto}" não é um status reconhecido. Use um de: ${STATUS_VALIDOS.join(', ')}.`,
      SEVERIDADE.ERRO,
      'status',
    );
    return null;
  }
  return bruto;
}

// ---------------------------------------------------------------------------
// Resolução de Regional/Marca (RN: nunca escolher por adivinhação)
// ---------------------------------------------------------------------------

async function resolverRegionalMarca(linhas) {
  const regionais = await cadastrosBasicosRepo.regionais.listar();
  const marcas = await cadastrosBasicosRepo.marcas.listar();

  for (const linha of linhas) {
    if (linha.situacao === SITUACAO.ERRO) continue;

    // Regional é opcional: vazia é aceita. Informada, precisa casar com o cadastro.
    if (linha.regional_original) {
      const resolvida = casarUnico(linha.regional_original, regionais, (r) => [r.codigo, r.nome]);
      if (resolvida === 'AMBIGUO') {
        adicionarMensagem(linha, CODIGOS.REGIONAL_AMBIGUA,
          `"${linha.regional_original}" corresponde a mais de uma regional cadastrada.`,
          SEVERIDADE.AVISO, 'regional');
      } else if (!resolvida) {
        adicionarMensagem(linha, CODIGOS.REGIONAL_NAO_ENCONTRADA,
          `Regional "${linha.regional_original}" não foi encontrada no cadastro.`,
          SEVERIDADE.AVISO, 'regional');
      } else {
        linha.regional_id = resolvida.id;
      }
    }

    // Marca é opcional: vazia é aceita. Informada, precisa casar com o cadastro.
    if (linha.marca_original) {
      const resolvida = casarUnico(linha.marca_original, marcas, (m) => [m.codigo, m.nome]);
      if (resolvida === 'AMBIGUO') {
        adicionarMensagem(linha, CODIGOS.MARCA_AMBIGUA,
          `"${linha.marca_original}" corresponde a mais de uma marca cadastrada.`,
          SEVERIDADE.AVISO, 'marca');
      } else if (!resolvida) {
        adicionarMensagem(linha, CODIGOS.MARCA_NAO_ENCONTRADA,
          `Marca "${linha.marca_original}" não foi encontrada no cadastro.`,
          SEVERIDADE.AVISO, 'marca');
      } else {
        linha.marca_id = resolvida.id;
      }
    }
  }
}

function adicionarMensagem(linha, codigo, mensagem, severidade, coluna) {
  linha.mensagens.push({ codigo, mensagem, severidade, coluna });
}

// ---------------------------------------------------------------------------
// Confronto com o banco (duplicidade e situação final)
// ---------------------------------------------------------------------------

/**
 * Consulta em lote e decide a SITUAÇÃO final de cada linha. Roda por último
 * porque depende de toda validação de arquivo já ter rodado (situação ERRO
 * de campo não é sobrescrita por "já cadastrado").
 */
async function confrontarComBanco(linhas) {
  const codigos = [...new Set(linhas.map((l) => l.codigo_loja).filter(Boolean))];
  const existentes = codigos.length
    ? await mapearEmLote(codigos, (bloco) => mapearCodigosExistentes(bloco))
    : new Map();

  for (const linha of linhas) {
    const idExistente = linha.codigo_loja ? existentes.get(linha.codigo_loja) : undefined;
    const pendencias = linha.pendencias_criacao ?? [];
    delete linha.pendencias_criacao;

    if (!idExistente) {
      // Código novo: cadastrar exige nome, UF e responsável.
      for (const p of pendencias) adicionarMensagem(linha, p.codigo, p.mensagem, p.severidade, p.coluna);
      continue;
    }

    // Código existente: a linha atualiza a loja. Campo obrigatório vazio é só
    // "não mexer"; UF ilegível vira aviso e a loja mantém a atual.
    linha.existente_id = String(idExistente);
    const ufInvalida = pendencias.find((p) => p.codigo === CODIGOS.ESTADO_INVALIDO);
    if (ufInvalida) {
      adicionarMensagem(linha, CODIGOS.ESTADO_IGNORADO,
        `"${ufInvalida.valor}" não é uma UF válida; a loja mantém a UF atual.`, SEVERIDADE.AVISO, 'estado');
    }
  }

  const comCnpj = linhas.filter((l) => l.cnpj && semErroDeCampo(l));
  if (comCnpj.length) {
    const cnpjs = comCnpj.map((l) => l.cnpj);
    const existentesCnpj = await mapearEmLote(cnpjs, (bloco) => mapearCnpjsExistentes(bloco));

    for (const linha of comCnpj) {
      // O CNPJ da própria loja que está sendo atualizada não é conflito.
      if (existentesCnpj.has(linha.cnpj) && existentesCnpj.get(linha.cnpj) !== linha.codigo_loja) {
        adicionarMensagem(linha, CODIGOS.CNPJ_JA_CADASTRADO,
          `Já existe uma loja cadastrada com este CNPJ (${existentesCnpj.get(linha.cnpj)}).`,
          SEVERIDADE.AVISO, 'cnpj');
      }
    }
  }

  for (const linha of linhas) linha.situacao = decidirSituacao(linha);
}

function semErroDeCampo(linha) {
  return !linha.mensagens.some((m) => m.severidade === SEVERIDADE.ERRO);
}

const CODIGOS_DUPLICADO_ARQUIVO = Object.freeze([
  CODIGOS.CODIGO_LOJA_DUPLICADO_ARQUIVO,
  CODIGOS.CNPJ_DUPLICADO_ARQUIVO,
]);

const CODIGOS_JA_CADASTRADO = Object.freeze([CODIGOS.CNPJ_JA_CADASTRADO]);

function decidirSituacao(linha) {
  if (linha.mensagens.some((m) => m.severidade === SEVERIDADE.ERRO
    && !CODIGOS_DUPLICADO_ARQUIVO.includes(m.codigo))) {
    return SITUACAO.ERRO;
  }
  if (linha.mensagens.some((m) => CODIGOS_DUPLICADO_ARQUIVO.includes(m.codigo))) {
    return SITUACAO.DUPLICADO_PLANILHA;
  }
  if (linha.mensagens.some((m) => CODIGOS_JA_CADASTRADO.includes(m.codigo))) {
    return SITUACAO.JA_CADASTRADO;
  }
  if (linha.mensagens.some((m) => [
    CODIGOS.REGIONAL_NAO_ENCONTRADA, CODIGOS.REGIONAL_AMBIGUA,
    CODIGOS.MARCA_NAO_ENCONTRADA, CODIGOS.MARCA_AMBIGUA,
  ].includes(m.codigo))) {
    return SITUACAO.REVISAR;
  }
  return linha.existente_id ? SITUACAO.ATUALIZAR : SITUACAO.PRONTO;
}

async function mapearCodigosExistentes(codigos) {
  const { rows } = await query(
    `SELECT id, codigo_loja FROM lojas WHERE codigo_loja = ANY($1) AND deleted_at IS NULL`,
    [codigos],
  );
  return new Map(rows.map((r) => [r.codigo_loja, r.id]));
}

async function mapearCnpjsExistentes(cnpjs) {
  const { rows } = await query(
    `SELECT cnpj, codigo_loja FROM lojas WHERE cnpj = ANY($1) AND deleted_at IS NULL`,
    [cnpjs],
  );
  return new Map(rows.map((r) => [r.cnpj, r.codigo_loja]));
}

/** Consulta em blocos — mesmo padrão de `usuario/importacao/validadorLinhas.js#mapearEmLote`. */
async function mapearEmLote(chaves, consultar, tamanho = 2000) {
  const mapa = new Map();
  for (let inicio = 0; inicio < chaves.length; inicio += tamanho) {
    // eslint-disable-next-line no-await-in-loop
    const parcial = await consultar(chaves.slice(inicio, inicio + tamanho));
    for (const [chave, valor] of parcial) mapa.set(chave, valor);
  }
  return mapa;
}

export default { validarLinhas };
