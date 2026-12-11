import lojaService from '../services/cadastro/lojaService.js';
import produtoService from '../services/cadastro/produtoService.js';
import importacaoProdutoService from '../services/cadastro/importacaoProdutoService.js';
import importacaoLojaService from '../services/cadastro/importacao/importacaoLojaService.js';
import basicosService from '../services/cadastro/basicosService.js';
import usuarioRepo from '../repositories/usuario.repository.js';
import { temPerfil } from '../services/auth/permissaoService.js';
import { PERFIS } from '../config/constants.js';
import { dadosValidados } from '../middlewares/validate.js';
import {
  pagina,
  serializarBasico,
  serializarImportacaoProduto,
  serializarImportacaoLoja,
  serializarLoja,
  serializarProduto,
} from '../serializers/cadastro.serializer.js';

function autorDe(req) {
  return {
    id: req.principal.sub,
    nome: req.principal.nome,
    ip: req.ip,
    userAgent: req.get('user-agent'),
  };
}

// --- lojas -----------------------------------------------------------------

export async function listarLojas(req, res) {
  const resultado = await lojaService.listar(dadosValidados(req, 'query'), req.principal);
  res.json(pagina(resultado, serializarLoja));
}

/** Lojas do próprio vínculo — sem exigir `loja.listar` (ver lojaService.minhasLojas). */
export async function minhasLojas(req, res) {
  const { status } = dadosValidados(req, 'query');
  const lojas = await lojaService.minhasLojas(req.principal, { status });
  res.json({ data: lojas.map(serializarLoja) });
}

export async function obterLoja(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarLoja(await lojaService.obter(id, req.principal)));
}

export async function criarLoja(req, res) {
  const loja = await lojaService.criar(req.body, autorDe(req));
  res.status(201).json(serializarLoja(loja));
}

export async function atualizarLoja(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarLoja(await lojaService.atualizar(id, req.body, autorDe(req))));
}

export async function desativarLoja(req, res) {
  const { id } = dadosValidados(req, 'params');
  await lojaService.desativar(id, autorDe(req));
  res.status(204).end();
}

// --- importação de lojas -----------------------------------------------------

export async function baixarModeloImportacaoLojas(req, res) {
  res.set('Content-Disposition', 'attachment; filename="modelo-importacao-lojas.xlsx"');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(await importacaoLojaService.modelo()));
}

export async function receberImportacaoLojas(req, res) {
  const resultado = await importacaoLojaService.receber({
    arquivo: req.file,
    autor: autorDe(req),
  });
  res.status(201).json({
    ...resultado,
    importacao: serializarImportacaoLoja(resultado.importacao),
  });
}

export async function analisarImportacaoLojas(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const { mapeamento } = dadosValidados(req, 'body');
  const resultado = await importacaoLojaService.analisar({
    importacaoId,
    mapeamento,
    autor: autorDe(req),
  });
  res.json({
    ...resultado,
    importacao: serializarImportacaoLoja(resultado.importacao),
  });
}

export async function validarImportacaoLojas(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const { linhas } = dadosValidados(req, 'body');
  const resultado = await importacaoLojaService.validar({
    importacaoId,
    linhasEditadas: linhas,
    autor: autorDe(req),
  });
  res.json({
    ...resultado,
    importacao: serializarImportacaoLoja(resultado.importacao),
  });
}

export async function confirmarImportacaoLojas(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const { linhas } = dadosValidados(req, 'body');
  const resultado = await importacaoLojaService.confirmar({
    importacaoId,
    linhas,
    autor: autorDe(req),
  });
  res.json({
    ...resultado,
    importacao: serializarImportacaoLoja(resultado.importacao),
  });
}

export async function obterImportacaoLojas(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const importacao = await importacaoLojaService.obter({ importacaoId, autor: autorDe(req) });
  res.json(serializarImportacaoLoja(importacao));
}

export async function baixarRelatorioImportacaoLojas(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const buffer = await importacaoLojaService.relatorio({ importacaoId, autor: autorDe(req) });
  res.set('Content-Disposition', `attachment; filename="importacao-${importacaoId}-nao-importadas.xlsx"`);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(buffer));
}

// --- produtos --------------------------------------------------------------

export async function listarProdutos(req, res) {
  const resultado = await produtoService.listar(dadosValidados(req, 'query'));
  res.json(pagina(resultado, serializarProduto));
}

export async function resumoProdutos(req, res) {
  res.json(await produtoService.resumo());
}

export async function listarCategoriasProdutos(req, res) {
  res.json({ data: await produtoService.listarCategorias() });
}

export async function obterProduto(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarProduto(await produtoService.obter(id)));
}

export async function criarProduto(req, res) {
  const produto = await produtoService.criar(req.body, autorDe(req));
  res.status(201).json(serializarProduto(produto));
}

export async function atualizarProduto(req, res) {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarProduto(await produtoService.atualizar(id, req.body, autorDe(req))));
}

export async function desativarProduto(req, res) {
  const { id } = dadosValidados(req, 'params');
  await produtoService.desativar(id, autorDe(req));
  res.status(204).end();
}

export async function adicionarCodigoBarras(req, res) {
  const { id } = dadosValidados(req, 'params');
  const produto = await produtoService.adicionarCodigoBarras(id, req.body, autorDe(req));
  res.status(201).json(serializarProduto(produto));
}

export async function removerCodigoBarras(req, res) {
  const { codigoId } = dadosValidados(req, 'params');
  res.json(serializarProduto(await produtoService.removerCodigoBarras(codigoId, autorDe(req))));
}

export async function apagarCatalogo(req, res) {
  res.json(await produtoService.apagarCatalogo(autorDe(req)));
}

export async function resolverCodigo(req, res) {
  const { codigo } = dadosValidados(req, 'params');
  const { loja_id: lojaId } = dadosValidados(req, 'query');
  const encontrado = await produtoService.resolverCodigo(codigo, lojaId, req.principal);
  res.json({
    produto_id: String(encontrado.produto_id),
    codigo_produto: encontrado.codigo_produto,
    descricao: encontrado.descricao,
    unidade_medida: encontrado.unidade_medida,
    fator_conversao: encontrado.fator_conversao,
    origem: encontrado.origem,
  });
}

// --- importação de SKUs ----------------------------------------------------

export async function baixarModeloImportacaoProdutos(req, res) {
  res.set('Content-Disposition', 'attachment; filename="modelo-planilha-padrao.xlsx"');
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(await importacaoProdutoService.modelo()));
}

export async function validarImportacaoProdutos(req, res) {
  const { somente_com_estoque: somenteComEstoque } = dadosValidados(req, 'body');
  const resultado = await importacaoProdutoService.validar({
    arquivo: req.file,
    somenteComEstoque: somenteComEstoque ?? false,
    autor: autorDe(req),
  });
  res.status(201).json({
    ...resultado,
    importacao: serializarImportacaoProduto(resultado.importacao),
  });
}

export async function confirmarImportacaoProdutos(req, res) {
  const { importacaoId } = dadosValidados(req, 'params');
  const resultado = await importacaoProdutoService.confirmar({
    importacaoId,
    autor: { ...autorDe(req), administra: temPerfil(req.principal, PERFIS.ADMIN) },
  });
  res.json({
    ...resultado,
    importacao: serializarImportacaoProduto(resultado.importacao),
  });
}

/** Usuários ativos para os selects de responsável/gestor (id, nome, e-mail). */
export async function listarResponsaveis(req, res) {
  const { perfil } = dadosValidados(req, 'query');
  const usuarios = await usuarioRepo.listarAtivosResumo({ perfil });
  res.json({
    data: usuarios.map((u) => ({ id: String(u.id), nome: u.nome, email: u.email })),
  });
}

// --- regionais e marcas ----------------------------------------------------

const listarBasico = (entidade) => async (req, res) => {
  res.json({ data: (await basicosService.listar(entidade)).map(serializarBasico) });
};

const criarBasico = (entidade) => async (req, res) => {
  res.status(201).json(serializarBasico(await basicosService.criar(entidade, req.body, autorDe(req))));
};

const atualizarBasico = (entidade) => async (req, res) => {
  const { id } = dadosValidados(req, 'params');
  res.json(serializarBasico(await basicosService.atualizar(entidade, id, req.body, autorDe(req))));
};

export const listarRegionais = listarBasico('regionais');
export const criarRegional = criarBasico('regionais');
export const atualizarRegional = atualizarBasico('regionais');

export const listarMarcas = listarBasico('marcas');
export const criarMarca = criarBasico('marcas');
export const atualizarMarca = atualizarBasico('marcas');

export default {
  listarLojas, minhasLojas, obterLoja, listarResponsaveis, criarLoja, atualizarLoja, desativarLoja,
  listarProdutos, listarCategoriasProdutos, obterProduto, criarProduto, atualizarProduto, desativarProduto,
  adicionarCodigoBarras, removerCodigoBarras, resolverCodigo, apagarCatalogo, resumoProdutos,
  baixarModeloImportacaoProdutos, validarImportacaoProdutos, confirmarImportacaoProdutos,
  baixarModeloImportacaoLojas, receberImportacaoLojas, analisarImportacaoLojas, validarImportacaoLojas,
  confirmarImportacaoLojas, obterImportacaoLojas, baixarRelatorioImportacaoLojas,
  listarRegionais, criarRegional, atualizarRegional,
  listarMarcas, criarMarca, atualizarMarca,
};
