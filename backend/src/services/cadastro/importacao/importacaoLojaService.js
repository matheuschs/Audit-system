import env from '../../../config/env.js';
import { ACAO_LOG } from '../../../config/constants.js';
import { pool } from '../../../config/database.js';
import storage from '../../../config/storage.js';
import { NaoEncontradoError, RegraNegocioError } from '../../../errors/AppError.js';
import importacaoRepo from '../../../repositories/lojaImportacao.repository.js';
import auditLogRepo from '../../../repositories/auditLog.repository.js';
import lojaService from '../lojaService.js';
import parserCsv from '../../importacao/parserCsv.js';
import parserXlsx from '../../importacao/parserXlsx.js';
import colunas, { CAMPOS, CAMPOS_OBRIGATORIOS, SEVERIDADE, SITUACAO } from './colunasLoja.js';
import { CAMPOS_EXTRAS_LOJA } from '../../../utils/camposExtrasLoja.js';
import { validarLinhas } from './validadorLinhasLoja.js';
import { gerarModeloImportacaoLojas } from './modeloImportacaoLoja.js';
import { gerarRelatorioErros } from './relatorioImportacaoLoja.js';

/**
 * Importação em massa de LOJAS (aba Lojas, perfil Administrador), no mesmo
 * desenho de quatro fases de `usuario/importacao/importacaoUsuarioService.js`:
 *
 *   1. `receber`   — guarda o arquivo, lê o cabeçalho e sugere o mapeamento.
 *   2. `analisar`  — com o mapeamento confirmado, resolve Regional/Marca e
 *                     valida linha a linha, devolvendo a prévia completa.
 *                     NÃO cria loja nenhuma.
 *   3. `validar`   — revalida linha(s) editada(s) manualmente na tela de
 *                     revisão, sem gravar nada.
 *   4. `confirmar` — só depois da revisão humana: revalida TUDO de novo
 *                     ("não confiar no preview" — entre as duas fases outro
 *                     Administrador pode ter cadastrado o mesmo código pela
 *                     tela) e cria em lote, cada loja em sua própria
 *                     transação.
 *
 * Decisões que valem registro:
 *
 * · **Reaproveita o cadastro individual, não duplica.** Cada linha aprovada
 *   passa por `lojaService.criar` — a MESMA função que `POST /lojas` chama.
 *   Validação de unicidade/CNPJ e trilha de auditoria da loja individual:
 *   um só lugar.
 *
 * · **Cada loja tem sua própria transação no commit.** `lojaService.criar`
 *   já abre a própria transação (via `withTransaction`) — chamá-la em loop
 *   dá exatamente esse isolamento sem esforço extra: uma linha ruim não
 *   pode custar as demais, e uma corrida perdida no meio do lote não desfaz
 *   as anteriores (elas são lojas válidas que já existem).
 *
 * · **Loja já cadastrada nunca é sobrescrita.** A linha é identificada,
 *   contada e informada, e a loja existente fica intocada.
 *
 * · **Regional/Marca nunca são criadas por adivinhação.** Texto que não casa
 *   com exatamente um registro do cadastro real fica em REVISAR — a tela
 *   oferece um select manual, nunca um "criar automaticamente".
 */

const LIMITE_LINHAS = env.LOJA_IMPORTACAO_MAX_LINHAS;
const LIMITE_PREVIA = 500;
const EXTENSAO_XLSX = /\.xlsx$/i;

// ---------------------------------------------------------------------------
// Fase 1 — envio e análise
// ---------------------------------------------------------------------------

export async function receber({ arquivo, autor }) {
  await limparSessoesExpiradas();

  const formato = EXTENSAO_XLSX.test(arquivo.originalname) ? 'XLSX' : 'CSV';

  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: 'importacoes/lojas',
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
    avisos: resolvidas.ignoradas.length
      ? [`Colunas não reconhecidas, ignoradas: ${resolvidas.ignoradas.map((c) => `"${c}"`).join(', ')}.`]
      : [],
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
      'Nenhuma loja foi encontrada na planilha.',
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

  const linhasBrutas = linhasEditadas.map((l) => montarCamposBrutos(l));
  const linhas = await validarLinhas(linhasBrutas);
  aplicarResolucaoManual(linhas, linhasEditadas);

  return montarResposta(importacao, linhas);
}

// ---------------------------------------------------------------------------
// Fase 3 — confirmação (só aqui lojas são criadas)
// ---------------------------------------------------------------------------

export async function confirmar({ importacaoId, linhas: linhasRevisadas, autor }) {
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
    const linhasSelecionadas = linhasRevisadas.filter((l) => l.selecionada !== false);
    const linhasBrutas = linhasSelecionadas.map((l) => montarCamposBrutos(l));

    const validadas = await validarLinhas(linhasBrutas);
    aplicarResolucaoManual(validadas, linhasSelecionadas);

    const criaveis = validadas.filter((l) => l.situacao === SITUACAO.PRONTO);
    // Só atualiza o que a pessoa REVISOU como atualização. Uma linha revisada
    // como "criar" cujo código foi cadastrado por outra pessoa entre a prévia
    // e a confirmação não sobrescreve essa loja — vira "Já existia".
    const situacaoRevisada = new Map(linhasSelecionadas.map((l) => [l.linha_numero, l.situacao]));
    const atualizaveis = validadas.filter((l) => l.situacao === SITUACAO.ATUALIZAR
      && situacaoRevisada.get(l.linha_numero) === SITUACAO.ATUALIZAR);
    // REVISAR, ERRO, DUPLICADO_PLANILHA, JA_CADASTRADO nunca gravam nada.

    const resultadoLinhas = [];
    let falhas = 0;

    for (const linha of criaveis) {
      // Cada loja na sua própria transação (`lojaService.criar` já abre a
      // dela): uma corrida de última hora numa linha não pode custar as demais.
      // eslint-disable-next-line no-await-in-loop
      const resultado = await criarUmaLinha(linha, autor);
      resultadoLinhas.push(resultado);
      if (resultado.situacao === 'FALHOU') falhas += 1;
    }

    for (const linha of atualizaveis) {
      // eslint-disable-next-line no-await-in-loop
      const resultado = await atualizarUmaLinha(linha, autor);
      resultadoLinhas.push(resultado);
      if (resultado.situacao === 'FALHOU') falhas += 1;
    }

    for (const linha of validadas) {
      if (!criaveis.includes(linha) && !atualizaveis.includes(linha)) {
        resultadoLinhas.push({
          linha: linha.linha_numero,
          codigo_loja: linha.codigo_loja,
          nome_loja: linha.nome_loja,
          situacao: mapaSituacaoResultado(linha.situacao),
          mensagem: linha.mensagens[0]?.mensagem ?? null,
          loja_id: null,
        });
      }
    }

    // Toda linha do resultado cai em exatamente uma destas categorias —
    // contar por exclusão evita que uma nova situação fique de fora só
    // porque o nome não é literalmente "IGNORADO".
    const criados = resultadoLinhas.filter((l) => l.situacao === 'CRIADA').length;
    const atualizados = resultadoLinhas.filter((l) => l.situacao === 'ATUALIZADA').length;
    const ignorados = resultadoLinhas
      .filter((l) => !['CRIADA', 'ATUALIZADA', 'FALHOU'].includes(l.situacao)).length;
    const statusFinal = falhas > 0 || ignorados > 0 ? 'CONCLUIDA_PARCIAL' : 'CONCLUIDA';

    const atualizada = await importacaoRepo.marcarConcluida(importacaoId, {
      status: statusFinal,
      criados,
      atualizados,
      ignorados,
      falhas,
      totalLinhas: validadas.length,
      resultado: resultadoLinhas,
    }, { client: pool });

    await registrarAuditoriaAgregada({ importacao: atualizada, criados, atualizados, ignorados, falhas, autor });

    await storage.remover(importacao.arquivo_path);

    return {
      importacao: atualizada,
      resultado: resultadoLinhas,
      criados,
      atualizados,
      ignorados,
      falhas,
    };
  } catch (erro) {
    await importacaoRepo.marcarStatus(importacaoId, 'FALHOU');
    throw erro;
  }
}

/** Cria (ou reconhece que já existe) UMA loja, em sua própria transação. */
async function criarUmaLinha(linha, autor) {
  const dados = {
    codigo_loja: linha.codigo_loja,
    nome_loja: linha.nome_loja,
    nome_fantasia: linha.nome_fantasia ?? undefined,
    cnpj: linha.cnpj ?? undefined,
    regional_id: linha.regional_id ?? undefined,
    marca_id: linha.marca_id ?? undefined,
    estado: linha.estado ?? undefined,
    cidade: linha.cidade ?? undefined,
    endereco: linha.endereco ?? undefined,
    cep: linha.cep ?? undefined,
    tipo_loja: linha.tipo_loja ?? undefined,
    status: linha.status ?? undefined,
    timezone: linha.timezone ?? undefined,
    observacoes: linha.observacoes ?? undefined,
    ...extrasDaLinha(linha),
  };

  try {
    const criada = await lojaService.criar(dados, autor);
    return {
      linha: linha.linha_numero, codigo_loja: linha.codigo_loja, nome_loja: linha.nome_loja,
      situacao: 'CRIADA', mensagem: null, loja_id: String(criada.id),
    };
  } catch (erro) {
    // Conflito de código (23505 do índice único, ou `ConflitoError` da
    // própria validação de unicidade de `lojaService`): outra requisição
    // cadastrou a mesma loja entre a prévia e a confirmação. Mesmo
    // raciocínio da importação de usuários — não aborta as demais.
    if (erro.code === '23505' || erro.codigo === 'CODIGO_LOJA_EM_USO') {
      return {
        linha: linha.linha_numero, codigo_loja: linha.codigo_loja, nome_loja: linha.nome_loja,
        situacao: 'JA_EXISTE', mensagem: 'Cadastrada por outra requisição durante a importação.', loja_id: null,
      };
    }
    return {
      linha: linha.linha_numero, codigo_loja: linha.codigo_loja, nome_loja: linha.nome_loja,
      situacao: 'FALHOU', mensagem: erro.message, loja_id: null,
    };
  }
}

/**
 * Atualiza UMA loja existente com o que a linha trouxe preenchido. Campo vazio
 * na planilha fica de fora — atualizar nunca apaga o que já está no cadastro.
 */
async function atualizarUmaLinha(linha, autor) {
  const candidatos = {
    nome_loja: linha.nome_loja, nome_fantasia: linha.nome_fantasia, cnpj: linha.cnpj,
    regional_id: linha.regional_id, marca_id: linha.marca_id,
    estado: linha.estado, cidade: linha.cidade, endereco: linha.endereco, cep: linha.cep,
    tipo_loja: linha.tipo_loja, status: linha.status, timezone: linha.timezone,
    observacoes: linha.observacoes,
    ...extrasDaLinha(linha),
  };
  const dados = Object.fromEntries(Object.entries(candidatos).filter(([, v]) => v !== null && v !== undefined));
  const base = { linha: linha.linha_numero, codigo_loja: linha.codigo_loja, nome_loja: linha.nome_loja };

  try {
    const loja = await lojaService.atualizar(linha.existente_id, dados, autor, { origem: 'IMPORTACAO' });
    return { ...base, nome_loja: loja.nome_loja, situacao: 'ATUALIZADA', mensagem: null, loja_id: String(loja.id) };
  } catch (erro) {
    return { ...base, situacao: 'FALHOU', mensagem: erro.message, loja_id: linha.existente_id };
  }
}

function extrasDaLinha(linha) {
  return Object.fromEntries(CAMPOS_EXTRAS_LOJA
    .filter((campo) => linha[campo] !== null && linha[campo] !== undefined)
    .map((campo) => [campo, linha[campo]]));
}

function mapaSituacaoResultado(situacaoPreview) {
  // ATUALIZAR aqui é a linha revisada como "criar" cujo código foi cadastrado
  // por outra pessoa no meio do caminho (ver `confirmar`).
  if (situacaoPreview === SITUACAO.JA_CADASTRADO || situacaoPreview === SITUACAO.ATUALIZAR) return 'JA_EXISTE';
  return 'IGNORADA';
}

// ---------------------------------------------------------------------------
// Consulta de sessão / relatório
// ---------------------------------------------------------------------------

export async function obter({ importacaoId, autor }) {
  return obterSessaoDoAutor(importacaoId, autor);
}

export async function modelo() {
  return gerarModeloImportacaoLojas();
}

export async function relatorio({ importacaoId, autor }) {
  const importacao = await obterSessaoDoAutor(importacaoId, autor);
  const linhasComProblema = (importacao.resultado ?? [])
    .filter((l) => l.situacao !== 'CRIADA' && l.situacao !== 'ATUALIZADA');
  return gerarRelatorioErros(linhasComProblema);
}

// ---------------------------------------------------------------------------

/**
 * Converte uma linha revisada (vinda do frontend, no formato da prévia) de
 * volta para os campos "crus" que `validarLinhas` espera — mesma forma de
 * `importacaoUsuarioService.js` ao remontar `linhasBrutas` para `validar`/
 * `confirmar`.
 */
function montarCamposBrutos(l) {
  return {
    numero: l.linha_numero,
    campos: {
      codigo_loja: l.codigo_loja, nome_loja: l.nome_loja, nome_fantasia: l.nome_fantasia,
      cnpj: l.cnpj, regional: l.regional_original, marca: l.marca_original,
      estado: l.estado, cidade: l.cidade, endereco: l.endereco, cep: l.cep,
      tipo_loja: l.tipo_loja, status: l.status, timezone: l.timezone, observacoes: l.observacoes,
      ...Object.fromEntries(CAMPOS_EXTRAS_LOJA.map((campo) => [campo, l[campo]])),
    },
  };
}

/**
 * Aplica a resolução manual de Regional/Marca (select real da tela de
 * revisão) sobre as linhas já revalidadas — reclassifica REVISAR para
 * PRONTO quando a pessoa escolheu explicitamente qual registro real é o
 * certo. Nunca cria Regional/Marca nova: `regional_id_editado`/
 * `marca_id_editado` só podem apontar para um registro que já existe (a
 * tela só oferece um <select> populado pelo cadastro real).
 */
function aplicarResolucaoManual(linhasValidadas, linhasOrigem) {
  const porNumero = new Map(linhasOrigem.map((l) => [l.linha_numero, l]));

  for (const linha of linhasValidadas) {
    const origem = porNumero.get(linha.linha_numero);
    if (!origem) continue;

    let mudou = false;
    if (origem.regional_id_editado && !linha.regional_id) {
      linha.regional_id = origem.regional_id_editado;
      linha.mensagens = linha.mensagens.filter((m) => m.coluna !== 'regional');
      mudou = true;
    }
    if (origem.marca_id_editado && !linha.marca_id) {
      linha.marca_id = origem.marca_id_editado;
      linha.mensagens = linha.mensagens.filter((m) => m.coluna !== 'marca');
      mudou = true;
    }

    if (mudou && !linha.mensagens.some((m) => m.severidade === SEVERIDADE.ERRO)) {
      const aindaPendente = linha.mensagens.some((m) => [
        'REGIONAL_NAO_ENCONTRADA', 'REGIONAL_AMBIGUA', 'MARCA_NAO_ENCONTRADA', 'MARCA_AMBIGUA',
      ].includes(m.codigo));
      if (!aindaPendente && [SITUACAO.REVISAR].includes(linha.situacao)) {
        linha.situacao = linha.existente_id ? SITUACAO.ATUALIZAR : SITUACAO.PRONTO;
      }
    }
  }
}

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
 * (sugestão automática aceita sem alteração). Ver comentário equivalente em
 * `importacaoUsuarioService.js#mapeamentoSalvoComoResolucao`.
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
    erro: linhas.filter((l) => l.situacao === SITUACAO.ERRO).length,
    duplicado_planilha: linhas.filter((l) => l.situacao === SITUACAO.DUPLICADO_PLANILHA).length,
    ja_cadastrado: linhas.filter((l) => l.situacao === SITUACAO.JA_CADASTRADO).length,
    atualizar: linhas.filter((l) => l.situacao === SITUACAO.ATUALIZAR).length,
  };

  return {
    importacao,
    ...contagem,
    linhas: linhas.slice(0, LIMITE_PREVIA),
    truncado: linhas.length > LIMITE_PREVIA,
  };
}

async function registrarAuditoriaAgregada({ importacao, criados, atualizados, ignorados, falhas, autor }) {
  // Uma entrada agregada, não uma por loja — mesmo raciocínio do aggregate
  // log das importações de produto/usuário: "fulano importou este arquivo,
  // com este hash, e criou N lojas" é o fato que interessa à trilha.
  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.CRIAR,
    entidade: 'loja_importacoes',
    entidadeId: importacao.id,
    valoresNovos: {
      arquivo: importacao.arquivo_nome,
      hash: importacao.arquivo_hash,
      total_linhas: importacao.total_linhas,
      criados,
      atualizados,
      ignorados,
      falhas,
    },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });
}

async function limparSessoesExpiradas() {
  const expiradas = await importacaoRepo.listarExpiradas();
  for (const sessao of expiradas) {
    // eslint-disable-next-line no-await-in-loop
    await storage.remover(sessao.arquivo_path).catch(() => {});
    // eslint-disable-next-line no-await-in-loop
    await importacaoRepo.marcarExpirada(sessao.id);
  }
}

export default {
  receber,
  analisar,
  validar,
  confirmar,
  obter,
  modelo,
  relatorio,
};
