import { ACAO_LOG, IMPORTACAO_SESSAO_TTL_HORAS } from '../../config/constants.js';
import env from '../../config/env.js';
import { withTransaction } from '../../config/database.js';
import storage from '../../config/storage.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import produtoRepo from '../../repositories/produto.repository.js';
import importacaoRepo from '../../repositories/importacaoProduto.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import parserCsv from '../importacao/parserCsv.js';
import parserXlsx from '../importacao/parserXlsx.js';
import colunas, { CAMPOS, CODIGOS, SEVERIDADE, SITUACAO } from './colunasProduto.js';
import { gerarModelo } from '../importacao/planilhaPadrao.js';

/**
 * Importação em massa do cadastro de produtos (SKUs), em duas fases.
 *
 *   1. `validar`   — guarda o arquivo, confere linha a linha contra o arquivo
 *                    E contra o banco, e devolve a prévia. NÃO grava produto.
 *   2. `confirmar` — só depois de a pessoa ver a prévia: grava numa transação.
 *
 * Separar as duas é o mesmo raciocínio da importação de saldo (RN-03): um
 * arquivo com a coluna trocada não pode virar catálogo errado descoberto
 * semanas depois, quando um auditor bipar o produto e ele não existir.
 *
 * Três decisões que valem registro:
 *
 * · **SKU já cadastrado nunca é sobrescrito** — com uma exceção: o produto
 *   PROVISÓRIO que a importação de saldo criou (inativo, só código e
 *   descrição, ver `produtoRepo.mapearCodigos`). Esse é completado e ativado
 *   pela linha, porque ignorá-lo deixava o SKU sem EAN para sempre e a
 *   bipagem do código de barras virava pendência. Fora isso, a linha é
 *   identificada, contada e informada, e o produto existente fica intocado. Importação em massa é
 *   justamente onde uma sobrescrita silenciosa apagaria um ajuste manual de
 *   categoria/criticidade feito por alguém — e o cadastro é editável pela tela
 *   de Produtos, que é o caminho para mudar um produto que já existe.
 *
 * · **Linha com erro não impede as boas.** Diferente da importação de saldo,
 *   onde uma linha ruim corrompe o estoque teórico inteiro e por isso bloqueia
 *   tudo, aqui cada linha é um cadastro independente: recusar 4.000 produtos
 *   por causa de 7 EANs errados obrigaria a pessoa a repetir o ciclo inteiro
 *   por um detalhe. As linhas recusadas ficam listadas para correção e
 *   reenvio.
 *
 * · **A confirmação relê o arquivo e reconsulta o banco.** A prévia envelhece:
 *   entre validar e confirmar, alguém pode cadastrar o mesmo SKU pela tela. O
 *   que decide é o índice único do Postgres no instante do INSERT, não o que
 *   o cliente mandou de volta.
 */

/**
 * Teto de linhas por arquivo. A leitura é em stream, mas a validação precisa
 * de um registro por linha em memória para montar a prévia e detectar
 * duplicidade. O valor vem de `IMPORTACAO_MAX_LINHAS` (200 mil por padrão — um
 * catálogo/saldo completo de loja passa de 90 mil linhas); acima disso o
 * caminho é dividir o arquivo, não deixar o container cair (R-08).
 */
const LIMITE_LINHAS = env.IMPORTACAO_MAX_LINHAS;

/** Quantas linhas a prévia devolve: as primeiras do arquivo e as com problema. */
const LIMITE_PREVIA = 200;
const LIMITE_PREVIA_PROBLEMAS = 200;

/** Tamanho do lote de INSERT — evita um único statement com dezenas de milhares de valores. */
const LOTE = 500;

const EXTENSAO_XLSX = /\.xlsx$/i;

// ---------------------------------------------------------------------------
// Fase 1 — envio e validação
// ---------------------------------------------------------------------------

export async function validar({ arquivo, autor, somenteComEstoque = false }) {
  const formato = EXTENSAO_XLSX.test(arquivo.originalname) ? 'XLSX' : 'CSV';

  const salvo = await storage.salvar(arquivo.buffer, {
    pasta: 'importacoes/produtos',
    nomeOriginal: arquivo.originalname,
  });

  let leitura;
  try {
    leitura = await lerArquivo({ caminho: salvo.caminho, formato, somenteComEstoque });
  } catch (erro) {
    // Arquivo ilegível não deixa lixo no storage: nada aqui ainda vale como
    // prova de origem de cadastro nenhum.
    await storage.remover(salvo.caminho);
    throw erro;
  }

  const { cabecalho, colunasResolvidas, linhas, semEstoque } = leitura;

  await confrontarComBanco(linhas);

  const contagem = contar(linhas);
  const status = contagem.linhas_novas + contagem.linhas_completar + contagem.linhas_vincular_ean
    + contagem.linhas_categoria > 0
    ? 'VALIDADA'
    : 'REJEITADA';

  const resumo = {
    problemas: contarProblemas(linhas),
    linhas_completar: contagem.linhas_completar,
    linhas_vincular_ean: contagem.linhas_vincular_ean,
    linhas_categoria: contagem.linhas_categoria,
    colunas_reconhecidas: [...colunasResolvidas.mapa.values()],
    colunas_ignoradas: colunasResolvidas.ignoradas,
    colunas_de_saldo: colunasResolvidas.colunas_de_saldo,
    // A opção vale também na CONFIRMAÇÃO, que relê o arquivo: fica guardada aqui.
    somente_com_estoque: somenteComEstoque,
    linhas_sem_estoque: semEstoque,
  };

  const importacao = await importacaoRepo.criar({
    arquivo_nome: arquivo.originalname,
    arquivo_path: salvo.caminho,
    arquivo_hash: salvo.hash,
    arquivo_bytes: salvo.bytes,
    formato,
    status,
    created_by: autor.id,
    total_linhas: contagem.total_linhas,
    linhas_novas: contagem.linhas_novas,
    linhas_existentes: contagem.linhas_existentes,
    linhas_erro: contagem.linhas_erro,
    resumo,
  });

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.CRIAR,
    entidade: 'produto_importacoes',
    entidadeId: importacao.id,
    valoresNovos: {
      arquivo: arquivo.originalname,
      hash: salvo.hash,
      formato,
      bytes: salvo.bytes,
      ...contagem,
    },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return {
    importacao,
    ...contagem,
    resumo,
    cabecalho,
    previa: montarPrevia(linhas),
    pode_confirmar: status === 'VALIDADA',
  };
}

// ---------------------------------------------------------------------------
// Fase 2 — confirmação
// ---------------------------------------------------------------------------

export async function confirmar({ importacaoId, autor }) {
  const importacao = await obterSessaoDoAutor(importacaoId, autor);
  garantirPendente(importacao);

  // O arquivo é relido FORA da transação de propósito: ler dezenas de milhares de linhas do
  // disco com uma transação aberta seguraria a conexão do pool sem precisar.
  // O que precisa de transação é a gravação — e a corrida com um cadastro
  // manual é resolvida pelo índice único, não por ter lido antes.
  const { linhas } = await lerArquivo({
    caminho: importacao.arquivo_path,
    formato: importacao.formato,
    somenteComEstoque: Boolean(importacao.resumo?.somente_com_estoque),
  });

  return withTransaction(async (client) => {
    const travada = await importacaoRepo.travarParaAplicacao(importacaoId, client);
    if (!travada) throw new NaoEncontradoError('Importação');
    garantirPendente(travada);

    await confrontarComBanco(linhas, { client });

    const novas = linhas.filter((l) => l.situacao === SITUACAO.NOVO);
    const aCompletar = linhas.filter((l) => l.situacao === SITUACAO.COMPLETAR);
    const aVincular = linhas.filter((l) => l.situacao === SITUACAO.VINCULAR_EAN);
    const aCategorizar = linhas.filter((l) => l.categoria_a_preencher);
    if (!novas.length && !aCompletar.length && !aVincular.length && !aCategorizar.length) {
      throw new RegraNegocioError(
        'NENHUM_PRODUTO_NOVO',
        'Nenhuma linha do arquivo resultou em produto novo. '
          + 'Todos os SKUs válidos já estão cadastrados.',
      );
    }

    // SKU com o zero do GTIN-14 (entrou antes desta regra): perde o zero antes de
    // qualquer gravação, porque completar e vincular já procuram pelos 13 dígitos.
    const aCorrigir = linhas.filter((l) => l.sku_a_corrigir).map((l) => l.sku_a_corrigir);
    for (let inicio = 0; inicio < aCorrigir.length; inicio += LOTE) {
      await produtoRepo.renomearCodigosEmLote(aCorrigir.slice(inicio, inicio + LOTE), autor.id, { client });
    }

    const criados = new Map();
    for (let inicio = 0; inicio < novas.length; inicio += LOTE) {
      const lote = novas.slice(inicio, inicio + LOTE).map((l) => colunas.comPadroes(l.produto));
      const inseridos = await produtoRepo.criarLoteImportacao(lote, autor.id, { client });
      for (const [codigo, id] of inseridos) criados.set(codigo, id);
    }

    const completados = new Map();
    for (let inicio = 0; inicio < aCompletar.length; inicio += LOTE) {
      const lote = aCompletar.slice(inicio, inicio + LOTE).map((l) => colunas.comPadroes(l.produto));
      const atualizados = await produtoRepo.completarProvisoriosEmLote(lote, autor.id, { client });
      for (const [codigo, id] of atualizados) completados.set(codigo, id);
    }

    // Só os códigos de barras dos produtos que de fato nasceram (ou foram
    // completados) agora. Um SKU que não entrou (conflito de última hora) não
    // pode ter o EAN vinculado a um produto que não é dele.
    const gravados = new Map([...criados, ...completados]);
    const vinculos = [...novas, ...aCompletar]
      .filter((l) => l.produto.codigo_barras && gravados.has(l.produto.codigo_produto))
      .map((l) => ({
        produto_id: gravados.get(l.produto.codigo_produto),
        codigo_barras: l.produto.codigo_barras.codigo,
        tipo: l.produto.codigo_barras.tipo,
      }));
    for (const l of aVincular) {
      vinculos.push({
        produto_id: l.produto_existente_id,
        codigo_barras: l.produto.codigo_barras.codigo,
        tipo: l.produto.codigo_barras.tipo,
      });
    }

    let codigosCriados = 0;
    for (let inicio = 0; inicio < vinculos.length; inicio += LOTE) {
      codigosCriados += await produtoRepo.adicionarCodigosBarrasEmLote(
        vinculos.slice(inicio, inicio + LOTE), autor.id, { client },
      );
    }

    // Produto já cadastrado e sem categoria ganha a da planilha; categoria existente fica.
    let categoriasPreenchidas = 0;
    const categorizar = aCategorizar.map((l) => ({
      produto_id: l.produto_existente_id, categoria: l.categoria_a_preencher,
    }));
    for (let inicio = 0; inicio < categorizar.length; inicio += LOTE) {
      categoriasPreenchidas += await produtoRepo.preencherCategoriasEmLote(
        categorizar.slice(inicio, inicio + LOTE), autor.id, { client },
      );
    }

    const contagem = contar(linhas);
    // Quem não entrou no INSERT (perdeu a corrida com um cadastro manual)
    // conta como já existente, não como criado: é o que aconteceu de fato.
    const ignorados = novas.length - criados.size + (aCompletar.length - completados.size);
    const totais = {
      produtos_criados: criados.size,
      codigos_barras_criados: codigosCriados,
      linhas_existentes: contagem.linhas_existentes + ignorados,
      resumo: {
        ...(travada.resumo ?? {}),
        problemas: contarProblemas(linhas),
        criados_na_corrida_perdida: ignorados,
        produtos_completados: completados.size,
        categorias_preenchidas: categoriasPreenchidas,
        skus_corrigidos: aCorrigir.length,
      },
      aplicada_por: autor.id,
    };

    const atualizada = await importacaoRepo.marcarAplicada(importacaoId, totais, { client });

    // Uma entrada agregada, não uma por produto: 238 linhas CRIAR na trilha
    // afogariam justamente o evento que interessa — "fulano importou este
    // arquivo, com este hash, e criou 238 produtos". O arquivo original fica
    // no storage, e o hash aqui amarra os dois.
    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'produto_importacoes',
        entidadeId: importacaoId,
        valoresAnteriores: { status: travada.status },
        valoresNovos: {
          status: 'APLICADA',
          arquivo: travada.arquivo_nome,
          hash: travada.arquivo_hash,
          total_linhas: contagem.total_linhas,
          produtos_criados: criados.size,
          produtos_completados: completados.size,
          categorias_preenchidas: categoriasPreenchidas,
          skus_corrigidos: aCorrigir.length,
          codigos_barras_criados: codigosCriados,
          linhas_existentes: totais.linhas_existentes,
          linhas_erro: contagem.linhas_erro,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return {
      importacao: atualizada,
      total_linhas: contagem.total_linhas,
      produtos_criados: criados.size,
      produtos_completados: completados.size,
      categorias_preenchidas: categoriasPreenchidas,
      produtos_com_ean_vinculado: aVincular.length,
      skus_corrigidos: aCorrigir.length,
      codigos_barras_criados: codigosCriados,
      linhas_existentes: totais.linhas_existentes,
      linhas_erro: contagem.linhas_erro,
      previa: montarPrevia(linhas),
    };
  });
}

// ---------------------------------------------------------------------------
// Leitura e validação
// ---------------------------------------------------------------------------

async function lerArquivo({ caminho, formato, somenteComEstoque = false }) {
  const parser = formato === 'XLSX' ? parserXlsx : parserCsv;
  const absoluto = storage.caminhoAbsoluto(caminho);

  let cabecalho;
  try {
    cabecalho = (await parser.lerCabecalho(absoluto)).colunas;
  } catch (erro) {
    throw new RegraNegocioError(
      'ARQUIVO_ILEGIVEL',
      `Não foi possível ler o arquivo: ${erro.message}`,
    );
  }

  if (!cabecalho?.filter((c) => c !== '').length) {
    throw new RegraNegocioError(
      'ARQUIVO_SEM_CABECALHO',
      'O arquivo está vazio ou não tem uma linha de cabeçalho reconhecível. '
        + 'Baixe o modelo de importação e preencha a partir dele.',
    );
  }

  const colunasResolvidas = colunas.resolverColunas(cabecalho);
  if (colunasResolvidas.faltando.length) {
    const rotulos = colunasResolvidas.faltando.map((campo) => CAMPOS[campo].rotulo);
    throw new RegraNegocioError(
      'COLUNAS_OBRIGATORIAS_AUSENTES',
      `O arquivo não tem ${rotulos.length === 1 ? 'a coluna' : 'as colunas'} `
        + `${rotulos.map((r) => `"${r}"`).join(' e ')}. `
        + 'Baixe o modelo de importação para conferir o formato esperado.',
      { faltando: rotulos, colunas_encontradas: cabecalho },
    );
  }

  // "Somente com estoque" precisa da coluna de saldo para decidir. Sem ela, filtrar seria
  // adivinhar — melhor recusar e dizer o que falta.
  if (somenteComEstoque && colunasResolvidas.indice_estoque === null) {
    throw new RegraNegocioError(
      'COLUNA_ESTOQUE_AUSENTE',
      'Para importar somente os produtos com estoque, a planilha precisa ter a coluna "Estoque". '
        + 'Não encontrei essa coluna: use a planilha padrão ou desmarque a opção.',
      { colunas_encontradas: cabecalho },
    );
  }

  const linhas = [];
  const skusVistos = new Map();
  const eansVistos = new Map();
  let semEstoque = 0;

  for await (const linha of parser.lerLinhas(absoluto)) {
    // Estoque zero (ou vazio) = o produto não está na loja: nem entra na prévia, nem conta
    // para duplicidade. Saldo negativo CONTA: é divergência de ERP, não ausência.
    if (somenteComEstoque) {
      const estoque = colunas.estoqueDaLinha(linha.campos, colunasResolvidas.indice_estoque);
      if (!estoque) {
        semEstoque += 1;
        continue;
      }
    }

    if (linhas.length >= LIMITE_LINHAS) {
      throw new RegraNegocioError(
        'ARQUIVO_MUITO_LONGO',
        `O arquivo passa de ${LIMITE_LINHAS.toLocaleString('pt-BR')} linhas. `
          + 'Divida em arquivos menores e importe um de cada vez.',
        { limite: LIMITE_LINHAS },
      );
    }

    linhas.push(colunas.validarLinha({
      campos: linha.campos,
      cabecalho: linha.cabecalho,
      colunas: colunasResolvidas,
      numero: linha.numero,
      skusVistos,
      eansVistos,
    }));
  }

  if (!linhas.length) {
    throw new RegraNegocioError(
      'ARQUIVO_SEM_LINHAS',
      somenteComEstoque && semEstoque
        ? `Nenhuma das ${semEstoque.toLocaleString('pt-BR')} linhas do arquivo tem estoque diferente de zero.`
        : 'O arquivo tem cabeçalho, mas nenhuma linha de produto.',
    );
  }

  return { cabecalho, colunasResolvidas, linhas, semEstoque };
}

/**
 * Confronta as linhas já válidas com o cadastro atual.
 *
 * Roda em duas consultas em lote (uma de SKU, uma de código de barras), e não
 * por linha: um arquivo de 5 mil produtos viraria 10 mil round-trips.
 *
 * A ordem importa. SKU existente é checado primeiro porque a linha inteira
 * será ignorada — reclamar do EAN de uma linha que nem vai ser gravada só
 * confundiria quem lê a prévia.
 */
async function confrontarComBanco(linhas, { client } = {}) {
  const candidatas = linhas.filter((l) => l.situacao === SITUACAO.NOVO);
  if (!candidatas.length) return;

  const existentes = await mapearEmLote(
    candidatas.flatMap((l) => (l.sku_com_zero ? [l.produto.codigo_produto, l.sku_com_zero] : [l.produto.codigo_produto])),
    (bloco) => produtoRepo.mapearCodigos(bloco, { client }),
  );

  for (const linha of candidatas) {
    const mesmoSku = existentes.get(linha.produto.codigo_produto);
    const existente = mesmoSku ?? existentes.get(linha.sku_com_zero);
    if (!existente) continue;
    if (!mesmoSku) {
      linha.sku_a_corrigir = { produto_id: existente.id, codigo_produto: linha.produto.codigo_produto };
    }
    if (existente.provisorio) {
      linha.situacao = SITUACAO.COMPLETAR;
      linha.produto_existente_id = existente.id;
      linha.mensagens.push({
        codigo: CODIGOS.SKU_COMPLETA_PROVISORIO,
        mensagem: `O SKU ${linha.produto.codigo_produto} foi criado provisório pela importação de `
          + 'saldo. Esta linha completa o cadastro dele (nome, EAN, categoria) e o ativa.',
        severidade: SEVERIDADE.AVISO,
        coluna: 'codigo_produto',
      });
      continue;
    }
    linha.situacao = SITUACAO.EXISTENTE;
    linha.produto_existente_id = existente.id;
    if (!existente.categoria && linha.produto.categoria) {
      linha.categoria_a_preencher = linha.produto.categoria;
    }
    linha.mensagens.push(mensagemSkuExistente(
      linha.produto.codigo_produto, existente.descricao, Boolean(linha.categoria_a_preencher),
    ));
  }

  const comEan = linhas.filter(
    (l) => [SITUACAO.NOVO, SITUACAO.COMPLETAR, SITUACAO.EXISTENTE].includes(l.situacao) && l.produto?.codigo_barras,
  );
  if (!comEan.length) return;

  const emUso = await mapearEmLote(
    comEan.map((l) => l.produto.codigo_barras.codigo),
    (bloco) => produtoRepo.mapearCodigosBarras(bloco, { client }),
  );

  for (const linha of comEan) {
    const dono = emUso.get(linha.produto.codigo_barras.codigo);

    // SKU já cadastrado: a planilha só acrescenta o EAN que ele ainda não tem.
    if (linha.situacao === SITUACAO.EXISTENTE) {
      const dele = dono && String(dono.produto_id) === String(linha.produto_existente_id);
      if (!dono || (dele && linha.sku_a_corrigir)) {
        linha.situacao = SITUACAO.VINCULAR_EAN;
        linha.mensagens = [];
      }
      continue;
    }

    if (!dono) continue;

    // O provisório já tem este EAN (veio do saldo): completar não é conflito.
    if (linha.situacao === SITUACAO.COMPLETAR
      && String(dono.produto_id) === String(linha.produto_existente_id)) continue;

    // A coluna do código trouxe o EAN e ele já é de um produto: é esse produto,
    // com outra SKU, e não um conflito nem um produto novo.
    if (linha.situacao === SITUACAO.NOVO && linha.sku_com_zero) {
      linha.situacao = SITUACAO.EXISTENTE;
      linha.mensagens.push(mensagemSkuExistente(dono.codigo_produto, linha.descricao));
      continue;
    }

    linha.situacao = SITUACAO.ERRO;
    linha.produto = null;
    linha.mensagens.push({
      codigo: CODIGOS.EAN_EM_USO,
      mensagem: `O código de barras ${linha.codigo_barras} já está vinculado ao produto `
        + `${dono.codigo_produto}. Um código ativo aponta para um único produto.`,
      severidade: SEVERIDADE.ERRO,
      coluna: 'codigo_barras',
    });
  }
}

function mensagemSkuExistente(sku, descricao, recebeCategoria = false) {
  return {
    codigo: CODIGOS.SKU_JA_EXISTE,
    mensagem: `O SKU ${sku} já existe no sistema ("${descricao}"). `
      + (recebeCategoria
        ? 'O produto atual não será alterado, só ganha a categoria, que está em branco.'
        : 'A linha foi ignorada e o produto atual não será alterado.'),
    severidade: SEVERIDADE.AVISO,
    coluna: 'codigo_produto',
  };
}

/** Consulta em blocos: `= ANY($1)` com 50 mil itens é um plano ruim. */
async function mapearEmLote(chaves, consultar, tamanho = 2000) {
  const mapa = new Map();
  for (let inicio = 0; inicio < chaves.length; inicio += tamanho) {
    const parcial = await consultar(chaves.slice(inicio, inicio + tamanho));
    for (const [chave, valor] of parcial) mapa.set(chave, valor);
  }
  return mapa;
}

// ---------------------------------------------------------------------------
// Resumo e prévia
// ---------------------------------------------------------------------------

function contar(linhas) {
  return {
    total_linhas: linhas.length,
    linhas_novas: linhas.filter((l) => l.situacao === SITUACAO.NOVO).length,
    linhas_completar: linhas.filter((l) => l.situacao === SITUACAO.COMPLETAR).length,
    linhas_vincular_ean: linhas.filter((l) => l.situacao === SITUACAO.VINCULAR_EAN).length,
    linhas_existentes: linhas.filter((l) => l.situacao === SITUACAO.EXISTENTE).length,
    // Produtos já cadastrados, sem categoria, que a planilha traz com categoria.
    linhas_categoria: linhas.filter((l) => l.categoria_a_preencher).length,
    linhas_erro: linhas.filter((l) => l.situacao === SITUACAO.ERRO).length,
  };
}

/** Quantas linhas por código de problema — "12 linhas com SKU vazio". */
function contarProblemas(linhas) {
  const contagem = {};
  for (const linha of linhas) {
    for (const codigo of new Set(linha.mensagens.map((m) => m.codigo))) {
      contagem[codigo] = (contagem[codigo] ?? 0) + 1;
    }
  }
  return contagem;
}

/**
 * A prévia devolve as primeiras linhas do arquivo E as primeiras com problema.
 *
 * As duas coisas, e não só o começo: num arquivo de 4 mil linhas cujos erros
 * estão da linha 3.000 em diante, uma prévia só do início mostraria tudo verde
 * ao lado de um contador dizendo "37 erros" — e a pessoa não teria como ver
 * quais são.
 */
function montarPrevia(linhas) {
  const escolhidas = new Map();

  for (const linha of linhas.slice(0, LIMITE_PREVIA)) {
    escolhidas.set(linha.linha_numero, linha);
  }

  let problemas = 0;
  for (const linha of linhas) {
    if (problemas >= LIMITE_PREVIA_PROBLEMAS) break;
    if (!linha.mensagens.length) continue;
    escolhidas.set(linha.linha_numero, linha);
    problemas += 1;
  }

  return [...escolhidas.values()]
    .sort((a, b) => a.linha_numero - b.linha_numero)
    .map(({ produto: _produto, sku_com_zero: _zero, sku_a_corrigir: _corrigir, produto_existente_id: _id, categoria_a_preencher: _cat, ...visivel }) => visivel);
}

/**
 * A sessão pertence a quem a criou (mesmo modelo de lojas e usuários): outro usuário, ou uma
 * sessão sem dono (anterior a esta regra), recebe 404 como se ela não existisse. Quem administra
 * (`autor.administra`) também confirma, mas só sessão que tenha dono. Sessão com mais de
 * `IMPORTACAO_SESSAO_TTL_HORAS` é recusada como expirada, igual aos irmãos.
 */
async function obterSessaoDoAutor(importacaoId, autor) {
  const importacao = await importacaoRepo.buscarPorId(importacaoId);
  const dono = importacao?.created_by != null;
  if (!importacao || !dono
    || (String(importacao.created_by) !== String(autor.id) && !autor.administra)) {
    throw new NaoEncontradoError('Importação');
  }
  garantirNaoExpirada(importacao);
  return importacao;
}

function garantirNaoExpirada(importacao) {
  const limite = new Date(importacao.created_at).getTime() + IMPORTACAO_SESSAO_TTL_HORAS * 3600 * 1000;
  if (limite < Date.now()) {
    throw new RegraNegocioError('IMPORTACAO_EXPIRADA', 'Esta sessão de importação expirou. Envie a planilha novamente.');
  }
}

function garantirPendente(importacao) {
  if (importacao.status === 'APLICADA') {
    throw new RegraNegocioError(
      'IMPORTACAO_JA_APLICADA',
      'Esta importação já foi confirmada. Envie o arquivo de novo para importar mais produtos.',
      { aplicada_em: importacao.aplicada_em },
    );
  }
  if (importacao.status !== 'VALIDADA') {
    throw new RegraNegocioError(
      'IMPORTACAO_NAO_VALIDADA',
      'Este arquivo não gerou nenhum produto novo e não pode ser confirmado.',
      { status: importacao.status },
    );
  }
}

export default { validar, confirmar, modelo: gerarModelo };
