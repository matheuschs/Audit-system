import bcrypt from 'bcrypt';

import env from '../../../config/env.js';
import { ACAO_LOG } from '../../../config/constants.js';
import { pool, withTransaction } from '../../../config/database.js';
import storage from '../../../config/storage.js';
import { NaoEncontradoError, RegraNegocioError } from '../../../errors/AppError.js';
import importacaoRepo from '../../../repositories/usuarioImportacao.repository.js';
import usuarioRepo from '../../../repositories/usuario.repository.js';
import auditLogRepo from '../../../repositories/auditLog.repository.js';
import eventoService from '../../notificacao/eventoService.js';
import usuarioService from '../usuarioService.js';
import parserCsv from '../../importacao/parserCsv.js';
import parserXlsx from '../../importacao/parserXlsx.js';
import { gerarSenhaProvisoria } from '../../../utils/senha.js';
import colunas, { CAMPOS, CAMPOS_OBRIGATORIOS, SITUACAO } from './colunasUsuario.js';
import { validarLinhas } from './validadorLinhas.js';
import { ehPrivilegiado } from './resolverPerfil.js';
import { gerarModeloImportacaoUsuarios } from './modeloImportacaoUsuario.js';
import { gerarRelatorioErros, gerarRelatorioCredenciais } from './relatoriosImportacaoUsuario.js';

/**
 * Importação em massa de USUÁRIOS (aba Usuários, perfil Administrador),
 * em duas fases — mesmo raciocínio de `importacaoProdutoService.js`:
 *
 *   1. `analisar`  — guarda o arquivo, lê, resolve perfil/unidade/regional
 *                     linha a linha e devolve a prévia. NÃO cria usuário.
 *   2. `confirmar` — só depois da revisão humana: revalida TUDO de novo
 *                     (seção 77 do pedido — "não confiar no preview": entre
 *                     as duas fases outro Administrador pode ter cadastrado
 *                     o mesmo e-mail pela tela) e cria em lote, cada usuário
 *                     em sua própria transação.
 *
 * Decisões que valem registro:
 *
 * · **Reaproveita o cadastro individual, não duplica.** Cada linha aprovada
 *   passa por `usuarioService.criarNaTransacao` — a MESMA função que
 *   `POST /usuarios` chama. Hash de senha, vínculo de perfil, trilha de
 *   auditoria: um só lugar (seção 3 do pedido).
 *
 * · **Cada usuário tem sua própria transação no commit.** Diferente da
 *   importação de SKU (uma transação para o lote inteiro), aqui uma linha
 *   ruim não pode custar as 199 boas (seção 44 do pedido). O preço é que uma
 *   corrida perdida no meio do lote não desfaz as anteriores — e não deveria:
 *   elas são usuários válidos que já existem.
 *
 * · **Perfil privilegiado nunca é concedido sem confirmação explícita**
 *   (seção 19/63 do pedido). `confirmar` recebe `privilegiadosConfirmados`
 *   (os números de linha que o Administrador confirmou manualmente na tela)
 *   e qualquer linha CONFIRMAR fora dessa lista é rejeitada — de novo, aqui,
 *   não só no frontend.
 *
 * · **Senha nunca é persistida.** A senha provisória de cada usuário criado
 *   fica em memória de processo (`CREDENCIAIS`), por até 30 minutos, e some
 *   no primeiro download ou na expiração — o que vier primeiro (seção 50 do
 *   pedido: a planilha/tabela não transporta credencial).
 */

const LIMITE_LINHAS = env.USUARIO_IMPORTACAO_MAX_LINHAS;
const LIMITE_PREVIA = 500;
const EXTENSAO_XLSX = /\.xlsx$/i;

/** senha provisória em memória, nunca em disco — ver cabeçalho do arquivo. */
const TTL_CREDENCIAIS_MS = 30 * 60 * 1000;
const CREDENCIAIS = new Map(); // importacaoId → { autorId, expiraEm, linhas: [{nome,email,senha}] }

// ---------------------------------------------------------------------------
// Fase 1 — envio e análise
// ---------------------------------------------------------------------------

export async function receber({ arquivo, autor }) {
  await limparSessoesExpiradas();

  const formato = EXTENSAO_XLSX.test(arquivo.originalname) ? 'XLSX' : 'CSV';

  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: 'importacoes/usuarios',
    nomeOriginal: arquivo.originalname,
  });

  let cabecalho;
  try {
    const parser = formato === 'XLSX' ? parserXlsx : parserCsv;
    cabecalho = (await parser.lerCabecalho(storage.caminhoAbsoluto(salvo.caminho))).colunas;
  } catch (erro) {
    await storage.remover(salvo.caminho);
    throw new RegraNegocioError('ARQUIVO_ILEGIVEL', `Não foi possível ler o arquivo: ${erro.message}`);
  }

  if (!cabecalho?.filter((c) => c !== '').length) {
    await storage.remover(salvo.caminho);
    throw new RegraNegocioError(
      'ARQUIVO_SEM_CABECALHO',
      'Não foi possível identificar as colunas da planilha. '
        + 'Baixe o modelo de importação e preencha a partir dele.',
    );
  }

  const resolvidas = colunas.resolverColunas(cabecalho);

  const importacao = await importacaoRepo.criar({
    arquivo_nome: arquivo.originalname,
    arquivo_path: salvo.caminho,
    arquivo_hash: salvo.hash,
    arquivo_bytes: salvo.bytes,
    formato,
    status: 'ANALISANDO',
    mapeamento: Object.fromEntries(resolvidas.mapa),
    created_by: autor.id,
  });

  const amostra = await lerAmostra({ caminho: salvo.caminho, formato });

  return {
    importacao,
    colunas: cabecalho,
    amostra,
    mapeamento_sugerido: mapeamentoParaResposta(resolvidas.mapa, cabecalho),
    campos_disponiveis: Object.entries(CAMPOS).map(([campo, def]) => ({
      campo,
      rotulo: def.rotulo,
      obrigatorio: def.obrigatorio,
    })),
    avisos: [
      ...(resolvidas.proibidas.length
        ? [`As colunas ${resolvidas.proibidas.map((c) => `"${c}"`).join(', ')} foram ignoradas: `
            + 'a planilha não pode transportar senha.']
        : []),
      ...(resolvidas.ignoradas.length
        ? [`Colunas não reconhecidas, ignoradas: ${resolvidas.ignoradas.map((c) => `"${c}"`).join(', ')}.`]
        : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Fase 2 — análise com mapeamento confirmado (prévia completa)
// ---------------------------------------------------------------------------

export async function analisar({ importacaoId, mapeamento, autor }) {
  const importacao = await obterSessaoDoAutor(importacaoId, autor);
  garantirEditavel(importacao);

  const resolvidas = mapeamento
    ? colunas.aplicarMapeamentoManual(await lerCabecalhoDaSessao(importacao), mapeamento)
    : mapeamentoSalvoComoResolucao(importacao.mapeamento);

  if (resolvidas.faltando?.length) {
    const rotulos = resolvidas.faltando.map((campo) => CAMPOS[campo].rotulo);
    throw new RegraNegocioError(
      'CAMPOS_OBRIGATORIOS_NAO_MAPEADOS',
      `A planilha não possui uma coluna mapeada para ${rotulos.map((r) => `"${r}"`).join(' e ')}.`,
      { faltando: rotulos },
    );
  }

  const linhasBrutas = await lerLinhasDaSessao(importacao, resolvidas.mapa);

  if (!linhasBrutas.length) {
    throw new RegraNegocioError(
      'ARQUIVO_SEM_LINHAS',
      'Nenhum usuário foi encontrado na planilha.',
    );
  }

  const linhas = await validarLinhas(linhasBrutas);

  await importacaoRepo.atualizarMapeamento(importacaoId, Object.fromEntries(resolvidas.mapa));
  await importacaoRepo.marcarStatus(importacaoId, 'ANALISADA');

  return montarResposta(importacao, linhas);
}

// ---------------------------------------------------------------------------
// Revalidação sem gravar — usada pela tela de revisão após edição manual
// ---------------------------------------------------------------------------

export async function validar({ importacaoId, linhasEditadas, autor }) {
  const importacao = await obterSessaoDoAutor(importacaoId, autor);
  garantirEditavel(importacao);

  const linhasBrutas = linhasEditadas.map((l) => ({
    numero: l.linha_numero,
    campos: {
      nome: l.nome, email: l.email, matricula: l.matricula, telefone: l.telefone_original ?? l.telefone,
      cargo: l.cargo, perfil: l.perfil_editado ?? l.perfil, regional: l.regional_original,
      unidade: l.unidade_original, status: l.ativo === false ? 'Inativo' : 'Ativo',
    },
  }));

  const linhas = await validarLinhas(linhasBrutas);
  return montarResposta(importacao, linhas);
}

// ---------------------------------------------------------------------------
// Fase 3 — confirmação (só aqui usuários são criados)
// ---------------------------------------------------------------------------

export async function confirmar({ importacaoId, linhas: linhasRevisadas, privilegiadosConfirmados = [], autor }) {
  const importacao = await importacaoRepo.buscarPorId(importacaoId);
  if (!importacao || String(importacao.created_by) !== String(autor.id)) {
    throw new NaoEncontradoError('Importação');
  }
  garantirEditavel(importacao);

  await importacaoRepo.marcarStatus(importacaoId, 'PROCESSANDO');

  try {
    // Revalida do zero — a prévia que o frontend manda de volta é só o ponto
    // de partida (seleção, edições manuais); o que decide é o que este
    // módulo recalcula agora, contra o estado ATUAL do banco.
    const linhasBrutas = linhasRevisadas
      .filter((l) => l.selecionada !== false)
      .map((l) => ({
        numero: l.linha_numero,
        campos: {
          nome: l.nome, email: l.email, matricula: l.matricula,
          telefone: l.telefone_original ?? l.telefone, cargo: l.cargo,
          perfil: l.perfil_editado ?? l.perfil, regional: l.regional_original,
          unidade: l.unidade_original, status: l.ativo === false ? 'Inativo' : 'Ativo',
        },
        escopoManual: l.escopo_tipo_editado
          ? { escopo_tipo: l.escopo_tipo_editado, escopo_id: l.escopo_id_editado }
          : null,
      }));

    const validadas = await validarLinhas(linhasBrutas.map(({ escopoManual, ...linha }) => linha));
    for (let i = 0; i < validadas.length; i += 1) {
      if (linhasBrutas[i].escopoManual) {
        validadas[i].escopo_tipo = linhasBrutas[i].escopoManual.escopo_tipo;
        validadas[i].escopo_id = linhasBrutas[i].escopoManual.escopo_id;
      }
    }

    const privilegiadosNumeros = new Set(privilegiadosConfirmados.map(Number));
    const criaveis = [];
    for (const linha of validadas) {
      if (linha.situacao === SITUACAO.PRONTO) {
        criaveis.push(linha);
      } else if (linha.situacao === SITUACAO.CONFIRMAR) {
        if (privilegiadosNumeros.has(linha.linha_numero)) {
          criaveis.push(linha);
        } else {
          linha.mensagens.push({
            codigo: 'PERFIL_PRIVILEGIADO_NAO_CONFIRMADO',
            mensagem: `O perfil ${linha.perfil} exige confirmação explícita antes de importar.`,
            severidade: 'AVISO',
            coluna: 'perfil',
          });
        }
      }
      // REVISAR, ERRO, DUPLICADO_PLANILHA, JA_CADASTRADO nunca criam usuário.
    }

    const resultadoLinhas = [];
    const senhas = [];
    let falhas = 0;

    for (const linha of criaveis) {
      // Cada usuário na sua própria transação (seção 44 do pedido): uma
      // corrida de última hora numa linha não pode custar as demais.
      // eslint-disable-next-line no-await-in-loop
      const resultado = await criarUmaLinha(linha, autor);
      resultadoLinhas.push(resultado.linha);
      if (resultado.senha) senhas.push(resultado.senha);
      if (resultado.linha.situacao === 'FALHOU') falhas += 1;
    }

    for (const linha of validadas) {
      if (!criaveis.includes(linha)) {
        resultadoLinhas.push({
          linha: linha.linha_numero,
          nome: linha.nome,
          email: linha.email,
          situacao: mapaSituacaoResultado(linha.situacao),
          mensagem: linha.mensagens[0]?.mensagem ?? null,
          usuario_id: null,
        });
      }
    }

    // Toda linha do resultado cai em exatamente uma destas três categorias
    // (CRIADO / FALHOU / o resto) — contar por exclusão evita que uma nova
    // situação (ex.: JA_EXISTE) fique de fora só porque o nome não é
    // literalmente "IGNORADO".
    const criados = resultadoLinhas.filter((l) => l.situacao === 'CRIADO').length;
    const ignorados = resultadoLinhas.filter((l) => l.situacao !== 'CRIADO' && l.situacao !== 'FALHOU').length;
    const statusFinal = falhas > 0 || ignorados > 0 ? 'CONCLUIDA_PARCIAL' : 'CONCLUIDA';

    const atualizada = await importacaoRepo.marcarConcluida(importacaoId, {
      status: statusFinal,
      criados,
      ignorados,
      falhas,
      totalLinhas: validadas.length,
      resultado: resultadoLinhas,
    }, { client: pool });

    await registrarAuditoriaAgregada({ importacao: atualizada, criados, ignorados, falhas, autor });

    if (criados > 0) {
      await emitirEventoAgregado({ importacao: atualizada, criados, autor });
    }

    if (senhas.length) {
      CREDENCIAIS.set(String(importacaoId), {
        autorId: autor.id,
        expiraEm: Date.now() + TTL_CREDENCIAIS_MS,
        linhas: senhas,
      });
    }

    await storage.remover(importacao.arquivo_path);

    return {
      importacao: atualizada,
      resultado: resultadoLinhas,
      criados,
      ignorados,
      falhas,
      tem_credenciais: senhas.length > 0,
    };
  } catch (erro) {
    await importacaoRepo.marcarStatus(importacaoId, 'FALHOU');
    throw erro;
  }
}

/** Cria (ou reconhece que já existe) UM usuário, em sua própria transação. */
async function criarUmaLinha(linha, autor) {
  const jaExiste = await usuarioRepo.buscarPorEmail(linha.email);
  if (jaExiste) {
    return {
      linha: {
        linha: linha.linha_numero, nome: linha.nome, email: linha.email,
        situacao: 'JA_EXISTE', mensagem: 'Já cadastrado — não foi alterado.', usuario_id: String(jaExiste.id),
      },
    };
  }

  try {
    const senhaProvisoria = gerarSenhaProvisoria();
    const senhaHash = await bcrypt.hash(senhaProvisoria, env.BCRYPT_ROUNDS);

    const criado = await withTransaction((client) => usuarioService.criarNaTransacao(client, {
      nome: linha.nome,
      email: linha.email,
      matricula: linha.matricula,
      telefone: linha.telefone,
      ativo: linha.ativo,
      senhaHash,
      perfis: linha.perfil
        ? [{ perfil: linha.perfil, escopo_tipo: linha.escopo_tipo ?? 'GLOBAL', escopo_id: linha.escopo_id ?? undefined }]
        : [],
    }, autor, { origem: 'IMPORTACAO', emitirEvento: false }));

    return {
      linha: {
        linha: linha.linha_numero, nome: linha.nome, email: linha.email,
        situacao: 'CRIADO', mensagem: null, usuario_id: String(criado.id),
      },
      senha: { nome: linha.nome, email: linha.email, senha: senhaProvisoria },
    };
  } catch (erro) {
    if (erro.code === '23505') {
      return {
        linha: {
          linha: linha.linha_numero, nome: linha.nome, email: linha.email,
          situacao: 'JA_EXISTE', mensagem: 'Cadastrado por outra requisição durante a importação.', usuario_id: null,
        },
      };
    }
    return {
      linha: {
        linha: linha.linha_numero, nome: linha.nome, email: linha.email,
        situacao: 'FALHOU', mensagem: erro.message, usuario_id: null,
      },
    };
  }
}

function mapaSituacaoResultado(situacaoPreview) {
  if (situacaoPreview === SITUACAO.JA_CADASTRADO) return 'JA_EXISTE';
  return 'IGNORADO';
}

// ---------------------------------------------------------------------------
// Consulta de sessão / credenciais / relatórios
// ---------------------------------------------------------------------------

export async function obter({ importacaoId, autor }) {
  return obterSessaoDoAutor(importacaoId, autor);
}

export async function modelo() {
  return gerarModeloImportacaoUsuarios();
}

/**
 * Download único da planilha de credenciais. Some da memória depois do
 * primeiro download OU no vencimento do TTL, o que vier primeiro — o
 * Administrador que perder a janela usa "Resetar senha" por usuário, como já
 * existe hoje (seção 48/50 do pedido).
 */
export async function credenciais({ importacaoId, autor }) {
  const chave = String(importacaoId);
  const entrada = CREDENCIAIS.get(chave);
  if (!entrada || String(entrada.autorId) !== String(autor.id) || entrada.expiraEm < Date.now()) {
    throw new NaoEncontradoError('Arquivo de credenciais (disponível uma única vez, por até 30 minutos)');
  }
  CREDENCIAIS.delete(chave);
  return gerarRelatorioCredenciais(entrada.linhas);
}

export async function relatorio({ importacaoId, autor }) {
  const importacao = await obterSessaoDoAutor(importacaoId, autor);
  const linhasComProblema = (importacao.resultado ?? []).filter((l) => l.situacao !== 'CRIADO');
  return gerarRelatorioErros(linhasComProblema);
}

// ---------------------------------------------------------------------------

async function obterSessaoDoAutor(importacaoId, autor) {
  const importacao = await importacaoRepo.buscarPorId(importacaoId);
  if (!importacao || String(importacao.created_by) !== String(autor.id)) {
    throw new NaoEncontradoError('Importação');
  }
  return importacao;
}

function garantirEditavel(importacao) {
  if (['CONCLUIDA', 'CONCLUIDA_PARCIAL', 'PROCESSANDO', 'FALHOU', 'EXPIRADA'].includes(importacao.status)) {
    throw new RegraNegocioError(
      'IMPORTACAO_NAO_EDITAVEL',
      `Esta importação está em status ${importacao.status} e não pode mais ser alterada.`,
    );
  }
  if (new Date(importacao.expira_em) < new Date()) {
    throw new RegraNegocioError('IMPORTACAO_EXPIRADA', 'Esta sessão de importação expirou. Envie a planilha novamente.');
  }
}

async function lerCabecalhoDaSessao(importacao) {
  const parser = importacao.formato === 'XLSX' ? parserXlsx : parserCsv;
  return (await parser.lerCabecalho(storage.caminhoAbsoluto(importacao.arquivo_path))).colunas;
}

async function lerLinhasDaSessao(importacao, mapa) {
  const parser = importacao.formato === 'XLSX' ? parserXlsx : parserCsv;
  const absoluto = storage.caminhoAbsoluto(importacao.arquivo_path);
  const linhas = [];

  for await (const linha of parser.lerLinhas(absoluto)) {
    if (linhas.length >= LIMITE_LINHAS) {
      throw new RegraNegocioError(
        'ARQUIVO_MUITO_LONGO',
        `A planilha passa de ${LIMITE_LINHAS.toLocaleString('pt-BR')} linhas. `
          + 'Divida em arquivos menores e importe um de cada vez.',
        { limite: LIMITE_LINHAS },
      );
    }

    const campos = {};
    for (const [indice, campo] of mapa) {
      campos[campo] = linha.campos[indice] ?? '';
    }
    linhas.push({ numero: linha.numero, campos });
  }

  return linhas;
}

async function lerAmostra({ caminho, formato }) {
  const parser = formato === 'XLSX' ? parserXlsx : parserCsv;
  const { amostra } = await parser.lerAmostra(storage.caminhoAbsoluto(caminho), { limite: 5 });
  return amostra;
}

/**
 * Reconstrói `{ mapa, faltando }` a partir do mapeamento já salvo na sessão
 * (sugestão automática aceita sem alteração, na chamada de `analisar` sem
 * `mapeamento` no corpo). Sem recalcular `faltando` aqui, uma planilha cujo
 * cabeçalho nunca teve "E-mail" nenhum passava batido: `resolverColunas` já
 * teria reportado a ausência no upload, mas ninguém consultava esse dado de
 * novo nesta chamada — só o branch de mapeamento MANUAL fazia essa conta.
 */
function mapeamentoSalvoComoResolucao(mapeamentoSalvo) {
  const mapa = new Map(Object.entries(mapeamentoSalvo ?? {}).map(([i, c]) => [Number(i), c]));
  const usados = new Set(mapa.values());
  return {
    mapa,
    faltando: CAMPOS_OBRIGATORIOS.filter((campo) => !usados.has(campo)),
  };
}

function mapeamentoParaResposta(mapa, cabecalho) {
  return [...mapa.entries()].map(([indice, campo]) => ({
    indice,
    coluna: cabecalho[indice],
    campo,
  }));
}

function montarResposta(importacao, linhas) {
  const contagem = {
    total_linhas: linhas.length,
    prontos: linhas.filter((l) => l.situacao === SITUACAO.PRONTO).length,
    revisar: linhas.filter((l) => l.situacao === SITUACAO.REVISAR).length,
    confirmar: linhas.filter((l) => l.situacao === SITUACAO.CONFIRMAR).length,
    erro: linhas.filter((l) => l.situacao === SITUACAO.ERRO).length,
    duplicado_planilha: linhas.filter((l) => l.situacao === SITUACAO.DUPLICADO_PLANILHA).length,
    ja_cadastrado: linhas.filter((l) => l.situacao === SITUACAO.JA_CADASTRADO).length,
  };

  return {
    importacao,
    ...contagem,
    tem_privilegiados: linhas.some((l) => l.privilegiado),
    linhas: linhas.slice(0, LIMITE_PREVIA),
    truncado: linhas.length > LIMITE_PREVIA,
  };
}

async function registrarAuditoriaAgregada({ importacao, criados, ignorados, falhas, autor }) {
  // Uma entrada agregada, não uma por usuário — mesmo raciocínio do
  // aggregate log da importação de SKU: "fulano importou este arquivo, com
  // este hash, e criou N usuários" é o fato que interessa à trilha.
  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.CRIAR,
    entidade: 'usuario_importacoes',
    entidadeId: importacao.id,
    valoresNovos: {
      arquivo: importacao.arquivo_nome,
      hash: importacao.arquivo_hash,
      total_linhas: importacao.total_linhas,
      criados,
      ignorados,
      falhas,
    },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });
}

async function emitirEventoAgregado({ importacao, criados, autor }) {
  await withTransaction((client) => eventoService.emitir(client, {
    tipoCodigo: 'USUARIO_IMPORTACAO_CONCLUIDA',
    contexto: {
      importacao: { id: importacao.id, arquivo: importacao.arquivo_nome, criados },
      autor: { id: autor.id, nome: autor.nome },
    },
    ocorrencia: `importacao_usuarios${importacao.id}`,
  }));
}

async function limparSessoesExpiradas() {
  const expiradas = await importacaoRepo.listarExpiradas();
  for (const sessao of expiradas) {
    // eslint-disable-next-line no-await-in-loop
    await storage.remover(sessao.arquivo_path).catch(() => {});
    // eslint-disable-next-line no-await-in-loop
    await importacaoRepo.marcarExpirada(sessao.id);
    CREDENCIAIS.delete(String(sessao.id));
  }
}

export default {
  receber,
  analisar,
  validar,
  confirmar,
  obter,
  modelo,
  credenciais,
  relatorio,
};
