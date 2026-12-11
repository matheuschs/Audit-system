import { ESCOPO } from '../../../config/constants.js';
import telefone from '../../notificacao/telefone.js';
import usuarioRepo from '../../../repositories/usuario.repository.js';
import lojaRepo from '../../../repositories/loja.repository.js';
import cadastrosBasicosRepo from '../../../repositories/cadastrosBasicos.repository.js';
import { query } from '../../../config/database.js';
import { CAMPOS, CODIGOS, SEVERIDADE, SITUACAO } from './colunasUsuario.js';
import { escopoPadrao, ehPrivilegiado, resolverPerfil } from './resolverPerfil.js';
import { casarUnico } from '../../importacao/casarTextoLivre.js';

const LIMITE = { nome: 150, matricula: 30, telefone: 20 };
const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Valida e resolve TODAS as linhas de uma importação, contra o arquivo e
 * contra o banco. Função pura de orquestração + consultas em lote — usada
 * tanto por `analisar` (prévia) quanto por `confirmar` (revalidação total,
 * seção 77 do pedido: "não confiar no preview").
 *
 * Duplicidade dentro do arquivo é detectada aqui porque só existe entre
 * linhas; duplicidade contra o banco também, com consultas em lote
 * (`= ANY($1)`) para não custar um round-trip por linha (mesmo raciocínio de
 * `importacaoProdutoService.js#confrontarComBanco`).
 *
 * @param {Array<{numero:number, campos:object}>} linhasBrutas  já com o
 *   mapeamento de colunas aplicado (ver importacaoUsuarioService)
 * @returns {Promise<Array>} uma entrada por linha, sempre — mesmo com erro.
 */
export async function validarLinhas(linhasBrutas) {
  const emailsVistos = new Map();
  const matriculasVistos = new Map();

  const linhas = linhasBrutas.map((linha) => validarLinhaIndividual(linha, {
    emailsVistos,
    matriculasVistos,
  }));

  await resolverUnidadesRegionais(linhas);
  await confrontarComBanco(linhas);

  return linhas;
}

// ---------------------------------------------------------------------------
// Validação individual (arquivo, sem banco)
// ---------------------------------------------------------------------------

function validarLinhaIndividual({ numero, campos }, { emailsVistos, matriculasVistos }) {
  const mensagens = [];
  const registrar = (codigo, mensagem, severidade = SEVERIDADE.ERRO, coluna = null) =>
    mensagens.push({ codigo, mensagem, severidade, coluna });

  const bruto = {
    nome: String(campos.nome ?? '').trim(),
    email: String(campos.email ?? '').trim().toLowerCase(),
    matricula: String(campos.matricula ?? '').trim(),
    telefone: String(campos.telefone ?? '').trim(),
    cargo: String(campos.cargo ?? '').trim(),
    perfil: String(campos.perfil ?? '').trim(),
    regional: String(campos.regional ?? '').trim(),
    unidade: String(campos.unidade ?? '').trim(),
    status: String(campos.status ?? '').trim(),
  };

  validarNome(bruto.nome, registrar);
  const emailValido = validarEmail(bruto.email, { numero, emailsVistos, registrar });
  const matriculaValida = validarMatricula(bruto.matricula, { numero, matriculasVistos, registrar });
  const telefoneNormalizado = validarTelefone(bruto.telefone, registrar);
  const ativo = interpretarStatus(bruto.status);

  const sugestao = resolverPerfil({
    cargo: bruto.cargo,
    perfilExplicito: bruto.perfil,
    unidade: bruto.unidade,
  });

  const temErroCampo = mensagens.some((m) => m.severidade === SEVERIDADE.ERRO);

  return {
    linha_numero: numero,
    nome: bruto.nome || null,
    email: emailValido ? bruto.email : (bruto.email || null),
    matricula: matriculaValida ? (bruto.matricula || null) : (bruto.matricula || null),
    telefone_original: bruto.telefone || null,
    telefone: telefoneNormalizado,
    cargo: bruto.cargo || null,
    regional_original: bruto.regional || null,
    unidade_original: bruto.unidade || null,
    ativo,
    perfil: sugestao.perfil,
    confianca: sugestao.confianca,
    motivo_perfil: sugestao.motivo,
    privilegiado: sugestao.privilegiado,
    escopo_tipo: null, // resolvido depois de conhecer regional_id/loja_id
    escopo_id: null,
    regional_id: null,
    loja_id: null,
    situacao: temErroCampo ? SITUACAO.ERRO : null, // situação final decidida ao fim do pipeline
    mensagens,
    editada: false,
  };
}

function excedeLimite({ valor, campo, registrar }) {
  const limite = LIMITE[campo];
  if (!limite || valor.length <= limite) return false;
  registrar(
    CODIGOS.VALOR_LONGO_DEMAIS,
    `"${CAMPOS[campo].rotulo}" tem ${valor.length} caracteres; o limite é ${limite}.`,
    SEVERIDADE.ERRO,
    campo,
  );
  return true;
}

function validarNome(nome, registrar) {
  if (!nome) {
    registrar(CODIGOS.NOME_VAZIO, 'Nome vazio.', SEVERIDADE.ERRO, 'nome');
    return;
  }
  if (nome.length < 3) {
    registrar(CODIGOS.NOME_VAZIO, 'Nome precisa ter ao menos 3 caracteres.', SEVERIDADE.ERRO, 'nome');
    return;
  }
  excedeLimite({ valor: nome, campo: 'nome', registrar });
}

function validarEmail(email, { numero, emailsVistos, registrar }) {
  if (!email) {
    registrar(CODIGOS.EMAIL_VAZIO, 'E-mail vazio.', SEVERIDADE.ERRO, 'email');
    return false;
  }
  if (!REGEX_EMAIL.test(email) || email.length > 180) {
    registrar(CODIGOS.EMAIL_INVALIDO, `"${email}" não é um e-mail válido.`, SEVERIDADE.ERRO, 'email');
    return false;
  }
  if (emailsVistos.has(email)) {
    registrar(
      CODIGOS.EMAIL_DUPLICADO_ARQUIVO,
      `O e-mail ${email} aparece mais de uma vez na planilha `
        + `(a primeira foi na linha ${emailsVistos.get(email)}).`,
      SEVERIDADE.ERRO,
      'email',
    );
    return false;
  }
  emailsVistos.set(email, numero);
  return true;
}

function validarMatricula(matricula, { numero, matriculasVistos, registrar }) {
  if (!matricula) return true; // opcional
  if (excedeLimite({ valor: matricula, campo: 'matricula', registrar })) return false;
  if (matriculasVistos.has(matricula)) {
    registrar(
      CODIGOS.MATRICULA_DUPLICADA_ARQUIVO,
      `A matrícula ${matricula} aparece mais de uma vez na planilha `
        + `(a primeira foi na linha ${matriculasVistos.get(matricula)}).`,
      SEVERIDADE.ERRO,
      'matricula',
    );
    return false;
  }
  matriculasVistos.set(matricula, numero);
  return true;
}

/** Telefone inválido é ERRO (não aviso): a coluna existe, mas o valor não presta. */
function validarTelefone(bruto, registrar) {
  if (!bruto) return null;
  const normalizado = telefone.paraEnvio(bruto);
  if (!normalizado) {
    registrar(
      CODIGOS.TELEFONE_INVALIDO,
      `"${bruto}" não é um telefone reconhecível. Use DDD + número, ex.: (88) 9 9999-8888.`,
      SEVERIDADE.ERRO,
      'telefone',
    );
    return null;
  }
  return normalizado;
}

function interpretarStatus(bruto) {
  const normalizado = bruto.toLowerCase();
  if (!normalizado) return true; // padrão do cadastro individual
  return !['inativo', 'nao', 'não', 'false', '0', 'n'].includes(normalizado);
}

// ---------------------------------------------------------------------------
// Resolução de unidade/regional (RN: nunca escolher por adivinhação)
// ---------------------------------------------------------------------------

async function resolverUnidadesRegionais(linhas) {
  const regionais = await cadastrosBasicosRepo.regionais.listar();
  const lojas = await listarLojasParaMatch();

  for (const linha of linhas) {
    if (linha.situacao === SITUACAO.ERRO) continue;

    if (linha.regional_original) {
      const resolvida = casarUnico(linha.regional_original, regionais, (r) => [r.codigo, r.nome]);
      if (resolvida === 'AMBIGUO') {
        adicionarMensagem(linha, CODIGOS.REGIONAL_AMBIGUA,
          `"${linha.regional_original}" corresponde a mais de uma regional cadastrada.`,
          SEVERIDADE.ERRO, 'regional');
      } else if (!resolvida) {
        adicionarMensagem(linha, CODIGOS.REGIONAL_NAO_ENCONTRADA,
          `Regional "${linha.regional_original}" não foi encontrada no cadastro.`,
          SEVERIDADE.ERRO, 'regional');
      } else {
        linha.regional_id = resolvida.id;
      }
    }

    if (linha.unidade_original) {
      const resolvida = casarUnico(linha.unidade_original, lojas, (l) => [
        l.codigo_loja, l.nome_loja, l.nome_fantasia,
      ]);
      if (resolvida === 'AMBIGUO') {
        adicionarMensagem(linha, CODIGOS.UNIDADE_AMBIGUA,
          `"${linha.unidade_original}" corresponde a mais de uma unidade cadastrada.`,
          SEVERIDADE.ERRO, 'unidade');
      } else if (!resolvida) {
        adicionarMensagem(linha, CODIGOS.UNIDADE_NAO_ENCONTRADA,
          `Unidade "${linha.unidade_original}" não foi encontrada no cadastro.`,
          SEVERIDADE.ERRO, 'unidade');
      } else {
        linha.loja_id = resolvida.id;
        if (!linha.regional_id && resolvida.regional_id) linha.regional_id = resolvida.regional_id;
      }
    }

    // Escopo sugerido só depois de saber se loja/regional foram resolvidas.
    if (linha.perfil) {
      const escopo = escopoPadrao(linha.perfil, {
        temUnidade: Boolean(linha.loja_id),
        temRegional: Boolean(linha.regional_id),
      });
      if (escopo === null) {
        adicionarMensagem(linha, CODIGOS.UNIDADE_NAO_ENCONTRADA,
          `O perfil ${linha.perfil} exige uma unidade, e nenhuma foi resolvida para esta linha.`,
          SEVERIDADE.AVISO, 'unidade');
      } else {
        linha.escopo_tipo = escopo;
        linha.escopo_id = escopo === ESCOPO.LOJA ? linha.loja_id
          : escopo === ESCOPO.REGIONAL ? linha.regional_id
            : null;
      }
    }
  }
}

async function listarLojasParaMatch() {
  // Sem paginação de 200 aqui — a resolução precisa ver o cadastro completo,
  // ao contrário da tela de usuários, que só alimenta um <select>.
  const lojas = [];
  let cursor;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop
    const pagina = await lojaRepo.listar({ cursor, limite: 500 });
    lojas.push(...pagina.data);
    if (!pagina.meta?.tem_mais) break;
    cursor = pagina.meta.cursor;
  }
  return lojas;
}

// `casarUnico`/`normalizarComparavel` moraram aqui e foram extraídas para
// `services/importacao/casarTextoLivre.js` (função pura, sem efeito
// colateral) porque a importação de Lojas precisa resolver Regional e Marca
// por texto com o mesmíssimo algoritmo — nunca escolher por adivinhação.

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
  const candidatas = linhas.filter((l) => l.email && semErroDeCampo(l));
  if (candidatas.length) {
    const emails = candidatas.map((l) => l.email);
    const matriculas = candidatas.filter((l) => l.matricula).map((l) => l.matricula);

    const [existentesPorEmail, existentesPorMatricula] = await Promise.all([
      mapearEmLote(emails, (bloco) => mapearEmailsExistentes(bloco)),
      matriculas.length ? mapearEmLote(matriculas, (bloco) => mapearMatriculasExistentes(bloco)) : new Map(),
    ]);

    for (const linha of candidatas) {
      if (existentesPorEmail.has(linha.email)) {
        adicionarMensagem(linha, CODIGOS.EMAIL_JA_CADASTRADO,
          `Já existe um usuário cadastrado com o e-mail ${linha.email}.`,
          SEVERIDADE.AVISO, 'email');
      } else if (linha.matricula && existentesPorMatricula.has(linha.matricula)) {
        adicionarMensagem(linha, CODIGOS.MATRICULA_JA_CADASTRADA,
          `Já existe um usuário cadastrado com a matrícula ${linha.matricula}.`,
          SEVERIDADE.AVISO, 'matricula');
      }
    }
  }

  for (const linha of linhas) linha.situacao = decidirSituacao(linha);
}

function semErroDeCampo(linha) {
  return !linha.mensagens.some((m) => m.severidade === SEVERIDADE.ERRO);
}

function decidirSituacao(linha) {
  if (linha.mensagens.some((m) => m.severidade === SEVERIDADE.ERRO
    && m.codigo !== CODIGOS.EMAIL_DUPLICADO_ARQUIVO
    && m.codigo !== CODIGOS.MATRICULA_DUPLICADA_ARQUIVO)) {
    return SITUACAO.ERRO;
  }
  if (linha.mensagens.some((m) => [
    CODIGOS.EMAIL_DUPLICADO_ARQUIVO, CODIGOS.MATRICULA_DUPLICADA_ARQUIVO,
  ].includes(m.codigo))) {
    return SITUACAO.DUPLICADO_PLANILHA;
  }
  if (linha.mensagens.some((m) => [CODIGOS.EMAIL_JA_CADASTRADO, CODIGOS.MATRICULA_JA_CADASTRADA].includes(m.codigo))) {
    return SITUACAO.JA_CADASTRADO;
  }
  if (!linha.perfil) return SITUACAO.REVISAR;
  if (ehPrivilegiado(linha.perfil)) return SITUACAO.CONFIRMAR;
  if (linha.confianca === 'REVISAR' || linha.confianca === 'MEDIA') return SITUACAO.REVISAR;
  return SITUACAO.PRONTO;
}

async function mapearEmailsExistentes(emails) {
  const { rows } = await query(
    `SELECT email FROM usuarios WHERE email = ANY($1::citext[]) AND deleted_at IS NULL`,
    [emails],
  );
  return new Map(rows.map((r) => [String(r.email).toLowerCase(), true]));
}

async function mapearMatriculasExistentes(matriculas) {
  const { rows } = await query(
    `SELECT matricula FROM usuarios WHERE matricula = ANY($1) AND deleted_at IS NULL`,
    [matriculas],
  );
  return new Map(rows.map((r) => [r.matricula, true]));
}

/** Consulta em blocos — mesmo padrão de `importacaoProdutoService.js#mapearEmLote`. */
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
