import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { ConflitoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import produtoRepo from '../../repositories/produto.repository.js';
import lojaRepo from '../../repositories/loja.repository.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import permissaoService from '../auth/permissaoService.js';
import { skuDoEan } from '../../utils/prefixosEan.js';

/**
 * Regras de negócio de produtos e códigos de barras.
 *
 * O catálogo é ÚNICO para a rede: o produto não pertence a loja nenhuma, e quem
 * pode `produto.*` age sobre o catálogo inteiro. A loja só importa para
 * resolver um código bipado (os prefixos de EAN dela), por isso
 * `garantirAcessoLoja` sobrevive apenas em `resolverCodigo`.
 */

/**
 * A loja está no alcance do usuário? Escopo do vínculo (loja/regional/global)
 * OU escalado em alguma auditoria dela — o auditor de outra regional que foi
 * escalado precisa resolver os códigos que bipa. Loja fora do alcance responde
 * "não encontrada", nunca "proibido": não confirma que o id existe.
 */
export async function garantirAcessoLoja(principal, lojaId) {
  const loja = await lojaRepo.buscarPorId(lojaId);
  if (!loja) throw new NaoEncontradoError('Loja');

  if (permissaoService.podeAcessarLoja(principal, { lojaId: loja.id, regionalId: loja.regional_id })) {
    return loja;
  }
  if (await auditoriaRepo.ehParticipanteDaLoja(loja.id, principal.sub)) return loja;

  throw new NaoEncontradoError('Loja');
}

async function carregarProduto(id) {
  const produto = await produtoRepo.buscarPorId(id);
  if (!produto) throw new NaoEncontradoError('Produto');
  return produto;
}

export async function listar(filtros) {
  return produtoRepo.listar({ ...filtros, limite: filtros.limit });
}

export async function obter(id) {
  return carregarProduto(id);
}

/** Resumo do catálogo (topo da aba Produtos). */
export async function resumo() {
  return produtoRepo.resumo();
}

/** Categorias distintas do catálogo — alimenta o seletor da auditoria cíclica. */
export async function listarCategorias() {
  return produtoRepo.listarCategorias();
}

export async function criar(dados, autor) {
  const existente = await produtoRepo.buscarPorCodigo(dados.codigo_produto);
  if (existente) {
    throw new ConflitoError(
      'CODIGO_PRODUTO_EM_USO',
      `Já existe um produto com o código ${dados.codigo_produto}.`,
    );
  }

  return withTransaction(async (client) => {
    const id = await produtoRepo.criar({ ...dados, autor_id: autor.id }, { client });

    for (const codigo of dados.codigos_barras ?? []) {
      await adicionarCodigoInterno({ ...codigo, produto_id: id, autor_id: autor.id }, client);
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'produtos',
        entidadeId: id,
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return produtoRepo.buscarPorId(id, { client });
  });
}

export async function atualizar(id, dados, autor) {
  const anterior = await carregarProduto(id);

  if (dados.codigo_produto && dados.codigo_produto !== anterior.codigo_produto) {
    const conflito = await produtoRepo.buscarPorCodigo(dados.codigo_produto);
    if (conflito && String(conflito.id) !== String(id)) {
      throw new ConflitoError('CODIGO_PRODUTO_EM_USO', 'Já existe um produto com este código.');
    }
  }

  return withTransaction(async (client) => {
    const produto = await produtoRepo.atualizar(id, { ...dados, autor_id: autor.id }, { client });
    if (!produto) throw new NaoEncontradoError('Produto');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: 'produtos',
        entidadeId: id,
        valoresAnteriores: recorte(anterior, dados),
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return produto;
  });
}

export async function desativar(id, autor) {
  const produto = await carregarProduto(id);

  await withTransaction(async (client) => {
    await produtoRepo.desativar(id, autor.id, { client });
    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'produtos',
        entidadeId: id,
        valoresAnteriores: {
          codigo_produto: produto.codigo_produto,
          descricao: produto.descricao,
        },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );
  });
}

/**
 * Apaga o catálogo inteiro (RN-50). Só o Administrador (a rota exige), e só sem
 * nenhuma auditoria em andamento: o catálogo é de toda a rede, então uma
 * contagem em qualquer loja ainda depende dele.
 */
export async function apagarCatalogo(autor) {
  return withTransaction(async (client) => {
    const emUso = await auditoriaRepo.listarNumerosComCatalogoEmUso({ client });
    if (emUso.length) {
      throw new ConflitoError(
        'CATALOGO_EM_USO',
        `O catálogo está em uso na auditoria ${emUso.join(', ')}. Finalize ou cancele antes de apagar as SKUs.`,
      );
    }

    const apagados = await produtoRepo.apagarCatalogo(autor.id, { client });

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'produtos',
        valoresAnteriores: { operacao: 'APAGAR_CATALOGO', ...apagados },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return apagados;
  });
}

export async function adicionarCodigoBarras(produtoId, dados, autor) {
  await carregarProduto(produtoId);

  return withTransaction(async (client) => {
    const criado = await adicionarCodigoInterno(
      { ...dados, produto_id: produtoId, autor_id: autor.id },
      client,
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'produtos_codigos_barras',
        entidadeId: criado.id,
        valoresNovos: { produto_id: produtoId, ...dados },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return produtoRepo.buscarPorId(produtoId, { client });
  });
}

export async function removerCodigoBarras(codigoId, autor) {
  const dono = await produtoRepo.buscarProdutoDoCodigoBarras(codigoId);
  if (!dono) throw new NaoEncontradoError('Código de barras');

  return withTransaction(async (client) => {
    const removido = await produtoRepo.removerCodigoBarras(codigoId, autor.id, { client });
    if (!removido) throw new NaoEncontradoError('Código de barras');

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.EXCLUIR,
        entidade: 'produtos_codigos_barras',
        entidadeId: codigoId,
        valoresAnteriores: { codigo_barras: removido.codigo_barras },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return produtoRepo.buscarPorId(removido.produto_id, { client });
  });
}

/** Consulta usada pela tela de contagem e pelo diagnóstico de bipagem. */
export async function resolverCodigo(codigo, lojaId, principal) {
  const loja = await garantirAcessoLoja(principal, lojaId);
  const limpo = String(codigo).trim();

  let encontrado = await produtoRepo.resolverCodigo(limpo);

  // Sem EAN cadastrado nem SKU igual: tenta a SKU embutida no EAN pelo prefixo da loja.
  if (!encontrado) {
    const sku = skuDoEan(limpo, loja.prefixos_ean);
    if (sku) {
      const porPrefixo = await produtoRepo.resolverCodigo(sku);
      if (porPrefixo) encontrado = { ...porPrefixo, origem: 'PREFIXO_EAN' };
    }
  }

  if (!encontrado) throw new NaoEncontradoError('Código');
  return encontrado;
}

// ---------------------------------------------------------------------------

async function adicionarCodigoInterno(dados, client) {
  try {
    return await produtoRepo.adicionarCodigoBarras(dados, { client });
  } catch (erro) {
    if (erro.code === '23505') {
      // Índice único parcial: o código já pertence a outro produto ativo.
      // Deixar passar tornaria a resolução do bip ambígua (RN-10).
      throw new ConflitoError(
        'CODIGO_BARRAS_EM_USO',
        `O código de barras ${dados.codigo_barras} já está vinculado a outro produto.`,
      );
    }
    if (erro.code === '23514') {
      throw new RegraNegocioError(
        'FATOR_CONVERSAO_INVALIDO',
        'O fator de conversão precisa ser maior que zero.',
      );
    }
    throw erro;
  }
}

function recorte(anterior, novos) {
  const saida = {};
  for (const campo of Object.keys(novos)) {
    if (campo in anterior) saida[campo] = anterior[campo];
  }
  return saida;
}

export default {
  garantirAcessoLoja,
  listar,
  resumo,
  listarCategorias,
  obter,
  criar,
  atualizar,
  desativar,
  apagarCatalogo,
  adicionarCodigoBarras,
  removerCodigoBarras,
  resolverCodigo,
};
