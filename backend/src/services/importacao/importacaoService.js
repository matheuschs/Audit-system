import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import { withTransaction } from '../../config/database.js';
import storage from '../../config/storage.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import importacaoRepo from '../../repositories/importacao.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import produtoRepo from '../../repositories/produto.repository.js';
import snapshotRepo from '../../repositories/snapshot.repository.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import configService from '../config/configService.js';
import auditoriaService from '../auditoria/auditoriaService.js';
import guards from '../auditoria/guards.js';
import cicloVidaService from '../auditoria/cicloVidaService.js';
import statusMachine, { STATUS } from '../auditoria/statusMachine.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';
import parserCsv from './parserCsv.js';
import parserXlsx from './parserXlsx.js';
import mapeamento from './mapeamentoService.js';
import validacao from './validacaoService.js';
import { eanDoCodigoDeProduto, interpretarCodigoBarras } from '../../utils/codigoBarras.js';
import { detectarSeparadorDecimal } from '../../utils/numero.js';

/**
 * Importação do saldo de estoque em duas fases (RN-03).
 *
 *   1. `enviar`   — guarda o arquivo, detecta colunas e sugere o mapeamento.
 *   2. `validar`  — percorre o arquivo e produz o relatório. NÃO grava saldo.
 *   3. `aplicar`  — só depois do gestor conferir: cria a versão de snapshot.
 *
 * Separar validar de aplicar é o que impede um arquivo com a coluna errada de
 * virar um estoque teórico errado descoberto só no fim da contagem.
 */

const LIMITE_AMOSTRA = 10;

export async function enviar({ auditoriaId, arquivo, autor, principal }) {
  const auditoria = await carregarAuditoriaEditavel(auditoriaId, principal);

  const tamanhoMaximoMb = await configService.resolverNumero(
    CHAVES.IMPORTACAO_TAMANHO_MAX_MB, { lojaId: auditoria.loja_id }, 50,
  );
  if (arquivo.size > tamanhoMaximoMb * 1024 * 1024) {
    throw new RegraNegocioError(
      'ARQUIVO_GRANDE_DEMAIS',
      `O arquivo tem ${(arquivo.size / 1024 / 1024).toFixed(1)} MB; o limite é ${tamanhoMaximoMb} MB `
        + '(parâmetro importacao.tamanho_maximo_mb).',
    );
  }

  const formato = arquivo.originalname.toLowerCase().endsWith('.xlsx') ? 'XLSX' : 'CSV';
  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: `importacoes/auditoria-${auditoriaId}`,
    nomeOriginal: arquivo.originalname,
  });

  const caminhoAbsoluto = storage.caminhoAbsoluto(salvo.caminho);
  const parser = formato === 'XLSX' ? parserXlsx : parserCsv;

  let amostra;
  try {
    amostra = await parser.lerAmostra(caminhoAbsoluto, { limite: LIMITE_AMOSTRA });
  } catch (erro) {
    await storage.remover(salvo.caminho);

    // SISTEMA_IMPORTACAO_FALHOU estava no catálogo desde a Fase 8+ e nunca
    // era emitido — este é o ponto real da falha TÉCNICA de leitura (arquivo
    // corrompido, formato inválido). `emitirIsolado`: o arquivo já foi
    // removido e a requisição vai lançar RegraNegocioError logo abaixo, então
    // não há transação de negócio para acoplar a emissão.
    const contextoNotificacao = await contextoDaAuditoria(auditoria, {
      autor: { id: autor.id, nome: autor.nome },
      importacao: { arquivo: arquivo.originalname },
      falha: { mensagem: erro.message },
    });
    await eventoService.emitirIsolado({
      tipoCodigo: 'SISTEMA_IMPORTACAO_FALHOU',
      contexto: contextoNotificacao,
      ocorrencia: `importacao-falha:${auditoriaId}:${salvo.caminho}`,
    });

    throw new RegraNegocioError(
      'ARQUIVO_ILEGIVEL',
      `Não foi possível ler o arquivo: ${erro.message}`,
    );
  }

  if (!amostra.colunas.length) {
    await storage.remover(salvo.caminho);
    throw new RegraNegocioError(
      'ARQUIVO_SEM_CABECALHO',
      'O arquivo não tem linha de cabeçalho reconhecível.',
    );
  }

  const importacao = await importacaoRepo.criar({
    auditoria_id: auditoriaId,
    arquivo_nome: arquivo.originalname,
    arquivo_path: salvo.caminho,
    arquivo_hash: salvo.hash,
    arquivo_bytes: salvo.bytes,
    formato,
    colunas_detectadas: amostra.colunas,
    usuario_id: autor.id,
  });

  const sugestao = mapeamento.sugerirMapeamento(amostra.colunas);
  const separadorSugerido = sugerirSeparadorDecimal(amostra, sugestao.mapa);

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.CRIAR,
    entidade: 'auditoria_importacoes',
    entidadeId: importacao.id,
    auditoriaId: auditoria.id,
    valoresNovos: { arquivo: arquivo.originalname, hash: salvo.hash, formato },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return {
    importacao,
    colunas: amostra.colunas,
    amostra: amostra.amostra,
    sugestao,
    separador_decimal_sugerido: separadorSugerido,
    delimitador: amostra.delimitador ?? null,
    campos_disponiveis: mapeamento.CAMPOS,
  };
}

/** Fase 2: percorre o arquivo inteiro e produz o relatório, sem gravar saldo. */
export async function validar({ auditoriaId, importacaoId, mapa, separadorDecimal, autor, principal }) {
  const auditoria = await carregarAuditoriaEditavel(auditoriaId, principal);
  const importacao = await carregarImportacao(importacaoId, auditoriaId);

  const problemas = mapeamento.validarMapeamento(mapa, importacao.colunas_detectadas);
  if (problemas.length) {
    throw new RegraNegocioError('MAPEAMENTO_INVALIDO', problemas[0], { problemas });
  }

  const permitirZero = await configService.resolverBooleano(
    CHAVES.IMPORTACAO_PERMITIR_QTD_ZERO,
    { lojaId: auditoria.loja_id },
    true,
  );

  // Sem separador informado vale o padrão configurado (por omissão ","), nunca a detecção do
  // arquivo: ela só pré-seleciona na tela, o usuário confirma. "12.5" em modo vírgula vira erro
  // NUMERO_FORMATO_AMBIGUO, não um saldo errado.
  const separador = separadorDecimal
    ?? await configService.resolver(CHAVES.IMPORTACAO_SEPARADOR_DECIMAL, { lojaId: auditoria.loja_id });

  const resultado = await percorrerArquivo({
    importacao,
    mapa,
    separadorDecimal: separador,
    permitirZero,
    prefixosEan: await lojaRepo.prefixosEan(auditoria.loja_id),
  });

  // SKU fora do cadastro da loja, mas com EAN que o cadastro conhece: a linha
  // passa a apontar para o SKU do cadastro, em vez de criar um duplicado.
  const casamento = await casarPorEan(resultado.itens);

  // Confronto com o cadastro: só avisos, nunca bloqueio (RN-04).
  const produtos = await mapearProdutos(casamento.itens);
  const ocorrenciasCadastro = validacao.validarContraCadastro(casamento.itens, produtos);
  const ocorrencias = [...resultado.ocorrencias, ...casamento.ocorrencias, ...ocorrenciasCadastro];

  const resumo = validacao.resumir(ocorrencias);
  const status = resumo.total_erros > 0 ? 'REJEITADA' : 'VALIDADA';

  await importacaoRepo.substituirOcorrencias(importacaoId, ocorrencias);
  // Prévia paginável de TODA linha do arquivo (não só as com problema) — tem
  // que juntar as duas fontes de ocorrência (percorrerArquivo + o confronto
  // com o cadastro, que só roda depois) por linha_numero, senão avisos de
  // "produto não cadastrado"/"descrição divergente" nunca apareceriam aqui.
  await importacaoRepo.substituirLinhas(importacaoId, montarLinhasPreview(casamento.itens, ocorrencias));
  const atualizada = await importacaoRepo.registrarValidacao(importacaoId, {
    status,
    mapeamento: { mapa, separador_decimal: separador },
    total_linhas: resultado.totalLinhas,
    linhas_validas: casamento.itens.length,
    linhas_erro: resumo.total_erros,
    linhas_aviso: resumo.total_avisos,
    mensagem_erro:
      status === 'REJEITADA'
        ? `${resumo.total_erros} linha(s) com erro impedem a importação.`
        : null,
  });

  const produtosNaoCadastrados = contarPorCodigo(ocorrenciasCadastro, 'PRODUTO_NAO_CADASTRADO');
  const politicaProduto = await configService.resolver(
    CHAVES.IMPORTACAO_PRODUTO_DESCONHECIDO, { lojaId: auditoria.loja_id },
  );

  // `importacao` (e não `atualizada`) porque é a leitura completa, que traz o
  // nome do arquivo; o UPDATE de validação devolve só o que ele mexeu.
  await notificarValidacao({
    auditoria, importacao, autor, status, resumo,
    totalLinhas: resultado.totalLinhas,
    linhasValidas: casamento.itens.length,
    produtosNaoCadastrados,
  });

  return {
    importacao: atualizada,
    resumo,
    pode_aplicar: status === 'VALIDADA',
    total_linhas: resultado.totalLinhas,
    linhas_validas: casamento.itens.length,
    linhas_ignoradas_sem_saldo: resultado.linhasIgnoradas,
    produtos_nao_cadastrados: produtosNaoCadastrados,
    casados_por_ean: contarPorCodigo(casamento.ocorrencias, 'PRODUTO_CASADO_POR_EAN'),
    politica_produto_desconhecido: politicaProduto ?? 'CRIAR_AUTOMATICAMENTE',
    primeiras_ocorrencias: ocorrencias.slice(0, 20),
  };
}

/**
 * Avisa sobre o resultado da validação do arquivo de saldo.
 *
 * Fora da transação de propósito: a validação não abre uma — ela grava
 * ocorrências e o status em chamadas independentes, e o importante aqui já
 * está persistido. Uma transação só para a notificação seria cerimônia sem
 * ganho.
 *
 * O aviso de "produtos não identificados" é independente do de erro: um arquivo
 * pode passar na validação e ainda assim trazer SKU que ninguém cadastrou
 * (RN-04 permite, é só um alerta) — e é exatamente esse caso silencioso que
 * costuma virar divergência inexplicada semanas depois.
 */
async function notificarValidacao({
  auditoria, importacao, autor, status, resumo, totalLinhas, linhasValidas, produtosNaoCadastrados,
}) {
  const contexto = await contextoDaAuditoria(auditoria, {
    autorId: autor.id,
    autor: { id: autor.id, nome: autor.nome },
    importacao: {
      id: importacao.id,
      arquivo: importacao.arquivo_nome,
      total_linhas: totalLinhas,
      linhas_validas: linhasValidas,
      linhas_aviso: resumo.total_avisos,
      total_erros: resumo.total_erros,
      produtos_desconhecidos: produtosNaoCadastrados,
    },
  });

  // Uma validação por importação: revalidar o mesmo arquivo com outro
  // mapeamento é um fato novo, e o id da importação muda a cada envio.
  const ocorrencia = `importacao${importacao.id}:${status}`;

  await eventoService.emitirIsolado({
    tipoCodigo: status === 'REJEITADA'
      ? 'ESTOQUE_IMPORTACAO_REJEITADA'
      : 'ESTOQUE_IMPORTACAO_CONCLUIDA',
    contexto,
    ocorrencia,
  });

  if (produtosNaoCadastrados > 0) {
    await eventoService.emitirIsolado({
      tipoCodigo: 'ESTOQUE_PRODUTOS_NAO_IDENTIFICADOS',
      contexto,
      ocorrencia: `importacao${importacao.id}:skus`,
    });
  }
}

/** Fase 3: cria a versão de snapshot a partir da importação já validada. */
export async function aplicar({ auditoriaId, importacaoId, autor, principal }) {
  const auditoria = await carregarAuditoriaEditavel(auditoriaId, principal);
  const importacao = await carregarImportacao(importacaoId, auditoriaId);

  if (importacao.status !== 'VALIDADA') {
    throw new RegraNegocioError(
      'IMPORTACAO_NAO_VALIDADA',
      'Valide o arquivo antes de aplicar. Só uma importação sem erros pode virar snapshot.',
      { status: importacao.status },
    );
  }

  const mapa = importacao.mapeamento?.mapa ?? {};
  const separadorDecimal = importacao.mapeamento?.separador_decimal ?? ',';

  const politicaProduto = await configService.resolver(
    CHAVES.IMPORTACAO_PRODUTO_DESCONHECIDO,
    { lojaId: auditoria.loja_id },
  );
  const permitirZero = await configService.resolverBooleano(
    CHAVES.IMPORTACAO_PERMITIR_QTD_ZERO,
    { lojaId: auditoria.loja_id },
    true,
  );

  const lidos = await percorrerArquivo({
    importacao, mapa, separadorDecimal, permitirZero,
    prefixosEan: await lojaRepo.prefixosEan(auditoria.loja_id),
  });
  // Mesmo casamento por EAN da validação: a prévia que o gestor aprovou é a
  // que vira snapshot.
  const { itens } = await casarPorEan(lidos.itens);

  if (!itens.length) {
    throw new RegraNegocioError('ARQUIVO_SEM_ITENS', 'O arquivo não produziu nenhum item válido.');
  }

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!guards.podeImportarSaldo(travada.status)) {
      throw new RegraNegocioError(
        'IMPORTACAO_FORA_DE_JANELA',
        `Auditoria em ${travada.status} não aceita importação de saldo.`,
      );
    }

    const ultimo = await snapshotRepo.ultimoDaAuditoria(auditoriaId, { client });
    if (ultimo?.congelado_em) {
      throw new RegraNegocioError(
        'IMPORTACAO_FORA_DE_JANELA',
        'O saldo desta auditoria já foi congelado e não pode ser trocado.',
      );
    }

    const categoriasFiltro = travada.tipo === 'CICLICA' ? travada.categorias : null;
    const resolvidos = await resolverProdutos({
      itens, politicaProduto, autorId: autor.id, client, categoriasFiltro,
    });

    if (!resolvidos.itens.length) {
      throw new RegraNegocioError(
        'NENHUM_PRODUTO_RESOLVIDO',
        categoriasFiltro
          ? 'Nenhum item do arquivo pertence às categorias desta auditoria cíclica.'
          : 'Nenhum item do arquivo pôde ser associado a um produto cadastrado.',
        { ignorados: resolvidos.ignorados, fora_da_categoria: resolvidos.foraDaCategoria },
      );
    }

    const codigosBarrasCriados = await vincularCodigosBarras(resolvidos.itens, autor.id, client);

    // Nova versão a cada aplicação: a tentativa anterior fica registrada.
    const snapshot = await snapshotRepo.criarVersao(
      { auditoriaId, importacaoId, origem: 'ARQUIVO', autorId: autor.id },
      { client },
    );

    await snapshotRepo.inserirItens(snapshot.id, resolvidos.itens, { client });
    const totais = await snapshotRepo.consolidarTotais(snapshot.id, { client });

    await auditoriaRepo.definirSnapshot(auditoriaId, snapshot.id, { client });
    await importacaoRepo.marcarAplicada(importacaoId, { client });

    // Antes de iniciar (fluxo antigo): RASCUNHO/AGENDADA → PREPARANDO; reimportar
    // mantém o status. Depois da contagem o status não muda: o saldo dispara a apuração.
    if (travada.status !== STATUS.CONTAGEM_FINALIZADA) {
      await statusMachine.transicionar(client, {
        auditoria: travada,
        statusNovo: STATUS.PREPARANDO,
        autor,
        metadados: {
          importacao_id: String(importacaoId),
          snapshot_id: String(snapshot.id),
          snapshot_versao: snapshot.versao,
          total_skus: totais.total_skus,
          produtos_criados: resolvidos.criados,
          itens_ignorados: resolvidos.ignorados,
          itens_fora_categoria: resolvidos.foraDaCategoria,
        },
      });
    }

    // Saldo depois da contagem: congela, concilia e apura as divergências agora.
    const apuracao = travada.status === STATUS.CONTAGEM_FINALIZADA
      ? await cicloVidaService.apurarAposSaldo(client, { auditoriaId, autor })
      : null;

    return {
      snapshot: { ...snapshot, ...totais },
      produtos_criados: resolvidos.criados,
      codigos_barras_criados: codigosBarrasCriados,
      itens_ignorados: resolvidos.ignorados,
      itens_fora_categoria: resolvidos.foraDaCategoria,
      apuracao,
    };
  });
}

export async function listar(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return importacaoRepo.listarDaAuditoria(auditoriaId);
}

export async function ocorrencias(auditoriaId, importacaoId, filtros, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  await carregarImportacao(importacaoId, auditoriaId);
  return importacaoRepo.listarOcorrencias(importacaoId, { ...filtros, limite: filtros.limit });
}

/** Prévia paginável de todas as linhas processadas na última validação. */
export async function linhas(auditoriaId, importacaoId, filtros, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  await carregarImportacao(importacaoId, auditoriaId);
  return importacaoRepo.listarLinhas(importacaoId, { ...filtros, limite: filtros.limit });
}

// ---------------------------------------------------------------------------

/** Percorre o arquivo em stream, validando linha a linha. */
async function percorrerArquivo({
  importacao, mapa, separadorDecimal, permitirZero, prefixosEan = [],
}) {
  const parser = importacao.formato === 'XLSX' ? parserXlsx : parserCsv;
  const caminho = storage.caminhoAbsoluto(importacao.arquivo_path);

  const itens = [];
  const ocorrenciasAcumuladas = [];
  const codigosVistos = new Set();
  let totalLinhas = 0;
  let linhasIgnoradas = 0;

  for await (const linha of parser.lerLinhas(caminho)) {
    totalLinhas += 1;

    const { item, ocorrencias: encontradas, ignorada } = validacao.validarLinha({
      campos: linha.campos,
      cabecalho: linha.cabecalho,
      mapa,
      numero: linha.numero,
      separadorDecimal,
      codigosVistos,
      permitirQuantidadeZero: permitirZero,
      ignorarSemSaldo: true,
      prefixosEan,
    });

    if (ignorada) linhasIgnoradas += 1;
    if (encontradas.length) ocorrenciasAcumuladas.push(...encontradas);
    if (item) itens.push(item);
  }

  validacao.garantirTotaisDoSaldo(itens);

  return { itens, ocorrencias: ocorrenciasAcumuladas, totalLinhas, linhasIgnoradas };
}

function mapearProdutos(itens) {
  return produtoRepo.mapearCodigos(itens.map((i) => i.codigo_produto));
}

/**
 * Casa pelo EAN a linha cujo SKU não está no cadastro da loja.
 *
 * É o caso do arquivo do ERP com o SKU num formato e o cadastro em outro
 * (ou do saldo exportado com o EAN na coluna de código): sem isto, o saldo
 * criava um produto duplicado e o EAN bipado na contagem caía no produto
 * do cadastro — "fora do saldo" de um lado, saldo sem contagem do outro.
 *
 * Também casa quando o SKU EXISTE, mas o EAN pertence a um produto cujo
 * código é o próprio EAN (18/11/2026). É o catálogo importado com o EAN na
 * coluna de código: o EAN bipado cai nesse produto, então o saldo tem de ir
 * para ele também. Antes, o saldo ia para o SKU curto (88077) e a contagem para
 * o produto do EAN (7891033880775), e o mesmo item aparecia como falta de um
 * lado e sobra do outro.
 *
 * Devolve CÓPIAS dos itens (o SKU trocado pelo do cadastro) e as ocorrências:
 * aviso por linha casada e ERRO se duas linhas do arquivo acabarem no mesmo
 * produto — o snapshot não pode ter o mesmo produto duas vezes.
 */
async function casarPorEan(itens, { client } = {}) {
  const ocorrencias = [];
  const candidatos = itens.filter((i) => i.codigo_barras);
  if (!candidatos.length) return { itens, ocorrencias };

  const cadastrados = await produtoRepo.mapearCodigos(candidatos.map((i) => i.codigo_produto), { client });
  const semSku = candidatos.filter((i) => !cadastrados.has(i.codigo_produto));

  // O dono de cada EAN, para todas as linhas: a do SKU cadastrado também pode ter o
  // EAN preso a um produto duplicado (código = EAN).
  const porEan = await produtoRepo.mapearCodigosBarras(candidatos.map((i) => i.codigo_barras), { client });
  // SKU que entrou com o zero do GTIN-14 antes da regra de 13 dígitos.
  const comZero = await produtoRepo.mapearCodigos(
    semSku.filter((i) => i.codigo_produto === i.codigo_barras).map((i) => `0${i.codigo_produto}`), { client },
  );
  if (!porEan.size && !comZero.size) return { itens, ocorrencias };

  /** O produto do EAN é o duplicado criado com o próprio EAN como código. */
  const ehDonoPeloProprioEan = (dono, ean) => Boolean(dono)
    && eanDoCodigoDeProduto(dono.codigo_produto) === ean;

  const resultado = itens.map((item) => {
    if (!item.codigo_barras) return item;
    const donoDoEan = porEan.get(item.codigo_barras);
    let dono = null;
    let mensagem = null;
    if (!cadastrados.has(item.codigo_produto)) {
      dono = donoDoEan
        ?? (comZero.has(`0${item.codigo_produto}`) ? { codigo_produto: `0${item.codigo_produto}` } : null);
      if (dono) {
        mensagem = `O SKU ${item.codigo_produto} não está no cadastro da loja; a linha foi associada ao `
          + `produto ${dono.codigo_produto} pelo código de barras ${item.codigo_barras}.`;
      }
    } else if (donoDoEan && donoDoEan.codigo_produto !== item.codigo_produto
      && ehDonoPeloProprioEan(donoDoEan, item.codigo_barras)) {
      dono = donoDoEan;
      mensagem = `O SKU ${item.codigo_produto} e o código de barras ${item.codigo_barras} estão em dois `
        + `produtos do cadastro; a linha foi associada ao produto ${dono.codigo_produto}, que é onde `
        + 'a bipagem desse código de barras cai.';
    }
    if (!dono) return item;
    ocorrencias.push({
      linha_numero: item.linha,
      erro_codigo: validacao.CODIGOS.PRODUTO_CASADO_POR_EAN,
      mensagem,
      severidade: validacao.SEVERIDADE.AVISO,
      coluna: 'codigo_produto',
      valor_original: item.codigo_produto,
    });
    return { ...item, codigo_produto: dono.codigo_produto };
  });

  const primeiraLinha = new Map();
  for (const item of resultado) {
    if (!primeiraLinha.has(item.codigo_produto)) {
      primeiraLinha.set(item.codigo_produto, item.linha);
      continue;
    }
    ocorrencias.push({
      linha_numero: item.linha,
      erro_codigo: validacao.CODIGOS.CODIGO_DUPLICADO,
      mensagem: `Esta linha e a linha ${primeiraLinha.get(item.codigo_produto)} apontam para o mesmo `
        + `produto (${item.codigo_produto}) — uma pelo SKU, outra pelo código de barras.`,
      severidade: validacao.SEVERIDADE.ERRO,
      coluna: 'codigo_produto',
      valor_original: item.codigo_produto,
    });
  }

  return { itens: resultado, ocorrencias };
}

/**
 * Valores da amostra só das colunas que a sugestão mapeou como número.
 * Votar com a descrição ("Perfume 2.0, 100ml") empurrava o separador errado.
 */
function sugerirSeparadorDecimal(amostra, mapa) {
  return detectarSeparadorDecimal(valoresDasColunasNumericas(amostra, mapa));
}

function valoresDasColunasNumericas(amostra, mapa) {
  const indices = amostra.colunas
    .map((coluna, indice) => (mapeamento.CAMPOS[mapa[coluna]]?.tipo === 'decimal' ? indice : -1))
    .filter((indice) => indice >= 0);
  if (!indices.length) return amostra.amostra.flat();
  return amostra.amostra.flatMap((linha) => indices.map((i) => linha[i]));
}

/**
 * Aplica a política de produto desconhecido (RN-04) e, se `categoriasFiltro`
 * vier preenchido (auditoria CICLICA), descarta itens fora do recorte —
 * inclusive produto recém-criado pela política CRIAR_AUTOMATICAMENTE, que
 * nasce sem categoria e por isso nunca casa com filtro nenhum: entrar numa
 * auditoria cíclica sem categoria conhecida seria pior que ficar de fora.
 */
async function resolverProdutos({ itens, politicaProduto, autorId, client, categoriasFiltro }) {
  const codigos = itens.map((i) => i.codigo_produto);
  let mapa = await produtoRepo.mapearCodigos(codigos, { client });

  const ausentes = itens.filter((i) => !mapa.has(i.codigo_produto));
  let criados = 0;

  if (ausentes.length) {
    if (politicaProduto === 'BLOQUEAR_IMPORTACAO') {
      throw new RegraNegocioError(
        'PRODUTOS_NAO_CADASTRADOS',
        `${ausentes.length} produto(s) do arquivo não estão cadastrados. ` +
          'O parâmetro importacao.produto_desconhecido está como BLOQUEAR_IMPORTACAO.',
        { total: ausentes.length, exemplos: ausentes.slice(0, 10).map((i) => i.codigo_produto) },
      );
    }

    if (politicaProduto === 'CRIAR_AUTOMATICAMENTE') {
      // Criados INATIVOS: entram na auditoria, mas ficam sinalizados para
      // revisão do cadastro depois.
      await produtoRepo.criarAusentesEmLote(ausentes, autorId, { client });
      mapa = await produtoRepo.mapearCodigos(codigos, { client });
      criados = ausentes.filter((i) => mapa.has(i.codigo_produto)).length;
    }
  }

  const filtroCategorias = categoriasFiltro?.length ? new Set(categoriasFiltro) : null;

  const resolvidos = [];
  let ignorados = 0;
  let foraDaCategoria = 0;

  for (const item of itens) {
    const produto = mapa.get(item.codigo_produto);
    if (!produto) {
      // Política IGNORAR_LINHA, ou produto que não pôde ser criado.
      ignorados += 1;
      continue;
    }
    if (filtroCategorias && !filtroCategorias.has(produto.categoria)) {
      foraDaCategoria += 1;
      continue;
    }
    resolvidos.push({ ...item, produto_id: produto.id, provisorio: produto.provisorio });
  }

  return { itens: resolvidos, criados, ignorados, foraDaCategoria };
}

/**
 * O EAN do arquivo vira código de barras do produto, sem passar pela importação de
 * SKUs — inclusive o provisório que esta mesma importação acabou de criar (antes ele
 * ficava sem código e a leitura na contagem nunca o reconhecia). EAN que já é de
 * outro produto cai no ON CONFLICT e não entra.
 */
async function vincularCodigosBarras(itens, autorId, client) {
  const vinculos = itens
    .filter((i) => i.codigo_barras)
    .map((i) => ({
      produto_id: i.produto_id,
      codigo_barras: i.codigo_barras,
      tipo: interpretarCodigoBarras(i.codigo_barras, { aceitarQualquer: true }).tipo,
    }));

  let criados = 0;
  for (let inicio = 0; inicio < vinculos.length; inicio += 500) {
    criados += await produtoRepo.adicionarCodigosBarrasEmLote(vinculos.slice(inicio, inicio + 500), autorId, { client });
  }
  return criados;
}

async function carregarAuditoriaEditavel(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  if (!guards.podeImportarSaldo(auditoria.status)) {
    throw new RegraNegocioError(
      'IMPORTACAO_FORA_DE_JANELA',
      `Auditoria em ${auditoria.status} não aceita importação de saldo. ` +
        'O saldo só pode ser importado antes do início da contagem.',
      { status: auditoria.status },
    );
  }

  // Depois da contagem só entra saldo que ainda não foi importado: o saldo importado é
  // congelado e apurado na hora, e auditoria antiga (saldo congelado ao iniciar) não
  // aceita outro.
  if (auditoria.status === 'CONTAGEM_FINALIZADA') {
    const ultimo = await snapshotRepo.ultimoDaAuditoria(auditoriaId);
    if (ultimo?.congelado_em) {
      throw new RegraNegocioError(
        'IMPORTACAO_FORA_DE_JANELA',
        'O saldo desta auditoria já foi importado e congelado.',
        { status: auditoria.status },
      );
    }
  }
  return auditoria;
}

async function carregarImportacao(importacaoId, auditoriaId) {
  const importacao = await importacaoRepo.buscarPorId(importacaoId);
  if (!importacao || String(importacao.auditoria_id) !== String(auditoriaId)) {
    throw new NaoEncontradoError('Importação');
  }
  return importacao;
}

function contarPorCodigo(ocorrencias, codigo) {
  return ocorrencias.filter((o) => o.erro_codigo === codigo).length;
}

/**
 * Junta `itens` (linhas que produziram um item válido, mesmo com aviso) e
 * `ocorrencias` (todo problema de toda linha, incluindo as que nunca viraram
 * item) num registro por linha para a prévia paginável.
 *
 * Linha que nunca virou item (erro bloqueante: código vazio/duplicado,
 * quantidade/custo/preço inválido) fica só com linha_numero + mensagens —
 * os campos mapeados ficam nulos porque a linha nunca chegou a ser
 * interpretada por completo.
 */
function montarLinhasPreview(itens, ocorrencias) {
  const mensagensPorLinha = new Map();
  for (const o of ocorrencias) {
    const lista = mensagensPorLinha.get(o.linha_numero) ?? [];
    lista.push({ codigo: o.erro_codigo, mensagem: o.mensagem, severidade: o.severidade, coluna: o.coluna ?? null });
    mensagensPorLinha.set(o.linha_numero, lista);
  }

  const situacaoDe = (mensagens) => {
    if (mensagens.some((m) => m.severidade === 'ERRO')) return 'ERRO';
    return mensagens.length ? 'AVISO' : 'OK';
  };

  const linhasVistas = new Set();
  const linhas = itens.map((item) => {
    linhasVistas.add(item.linha);
    const mensagens = mensagensPorLinha.get(item.linha) ?? [];
    return {
      linha_numero: item.linha,
      codigo_produto: item.codigo_produto,
      descricao: item.descricao,
      quantidade: item.quantidade,
      custo_unitario: item.custo_unitario,
      preco_venda: item.preco_venda,
      dados_extras: item.dados_extras,
      situacao: situacaoDe(mensagens),
      mensagens,
    };
  });

  for (const [linhaNumero, mensagens] of mensagensPorLinha) {
    if (linhasVistas.has(linhaNumero)) continue;
    linhas.push({
      linha_numero: linhaNumero,
      codigo_produto: null,
      descricao: null,
      quantidade: null,
      custo_unitario: null,
      preco_venda: null,
      dados_extras: null,
      situacao: situacaoDe(mensagens),
      mensagens,
    });
  }

  return linhas;
}

// Reaproveitados pela integração ERP (seções 7/38): a política de produto
// desconhecido (RN-04) e a janela de importação são as mesmas, venha o saldo
// de arquivo ou de API — só a fonte das linhas muda.
export { resolverProdutos, carregarAuditoriaEditavel, casarPorEan };

export default {
  enviar, validar, aplicar, listar, ocorrencias, linhas, resolverProdutos, carregarAuditoriaEditavel,
};
