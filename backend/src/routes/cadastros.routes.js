import { Router } from 'express';
import { z } from 'zod';

import controller from '../controllers/cadastro.controller.js';
import authorize, { exigirPerfil } from '../middlewares/authorize.js';
import { limiteUpload } from '../middlewares/rateLimit.js';
import { receberPlanilha } from '../middlewares/upload.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERFIS, PERM } from '../config/constants.js';
import {
  booleanoOpcional, idSchema, paramsIdSchema, perfilSchema,
} from '../validators/comum.schema.js';
import {
  analisarImportacaoLojaSchema,
  atualizarBasicoSchema,
  atualizarLojaSchema,
  atualizarProdutoSchema,
  atualizarRegionalSchema,
  cadastroBasicoSchema,
  codigoBarrasSchema,
  confirmarImportacaoLojaSchema,
  criarLojaSchema,
  criarProdutoSchema,
  criarRegionalSchema,
  listarLojasSchema,
  listarProdutosSchema,
  validarImportacaoLojaSchema,
} from '../validators/cadastro.schema.js';

// --- lojas -----------------------------------------------------------------
export const lojasRouter = Router();

const queryMinhasLojas = z.object({
  status: z.enum(['ATIVA', 'INATIVA', 'EM_IMPLANTACAO', 'ENCERRADA']).optional(),
});

lojasRouter.get(
  '/',
  authorize(PERM.LOJA_LISTAR),
  validate(listarLojasSchema, 'query'),
  asyncHandler(controller.listarLojas),
);
// Pessoas que podem ser escolhidas como responsável da loja ou gestor da
// regional: usuários ativos, só nome e e-mail. Antes de "/:id" para não ser
// capturada como id; mesma permissão de quem cadastra ou edita.
lojasRouter.get(
  '/opcoes/responsaveis',
  authorize([PERM.LOJA_CRIAR, PERM.LOJA_EDITAR]),
  // `?perfil=GESTOR_REGIONAL`: o seletor de gestor da regional só lista quem tem o perfil.
  validate(z.object({ perfil: perfilSchema.optional() }), 'query'),
  asyncHandler(controller.listarResponsaveis),
);

// Antes de "/:id": alimenta o seletor de loja de telas como Produtos sem
// exigir `loja.listar` — o acesso é sempre restrito ao próprio vínculo do
// usuário (ver lojaService.minhasLojas), nunca à rede inteira.
lojasRouter.get(
  '/minha',
  validate(queryMinhasLojas, 'query'),
  asyncHandler(controller.minhasLojas),
);
lojasRouter.post(
  '/',
  authorize(PERM.LOJA_CRIAR),
  validate(criarLojaSchema),
  asyncHandler(controller.criarLoja),
);

// --- importação de lojas em massa ------------------------------------------
//
// Antes de "/:id", mesmo motivo das rotas de importação de SKU em
// `produtosRouter`: sem isso, "/importacoes/..." cairia em "/:id". `loja.importar`
// é DIFERENTE de `loja.criar`: cadastrar uma loja na tela e despejar um lote de
// aberturas de uma vez têm consequências diferentes se saírem errado.
const paramsImportacaoLoja = z.object({ importacaoId: idSchema });

lojasRouter.get(
  '/importacoes/modelo',
  authorize(PERM.LOJA_IMPORTAR),
  asyncHandler(controller.baixarModeloImportacaoLojas),
);
lojasRouter.post(
  '/importacoes',
  authorize(PERM.LOJA_IMPORTAR),
  limiteUpload,
  receberPlanilha('arquivo'),
  asyncHandler(controller.receberImportacaoLojas),
);
lojasRouter.post(
  '/importacoes/:importacaoId/analisar',
  authorize(PERM.LOJA_IMPORTAR),
  validate(paramsImportacaoLoja, 'params'),
  validate(analisarImportacaoLojaSchema),
  asyncHandler(controller.analisarImportacaoLojas),
);
lojasRouter.post(
  '/importacoes/:importacaoId/validar',
  authorize(PERM.LOJA_IMPORTAR),
  validate(paramsImportacaoLoja, 'params'),
  validate(validarImportacaoLojaSchema),
  asyncHandler(controller.validarImportacaoLojas),
);
lojasRouter.post(
  '/importacoes/:importacaoId/confirmar',
  authorize(PERM.LOJA_IMPORTAR),
  validate(paramsImportacaoLoja, 'params'),
  validate(confirmarImportacaoLojaSchema),
  asyncHandler(controller.confirmarImportacaoLojas),
);
lojasRouter.get(
  '/importacoes/:importacaoId',
  authorize(PERM.LOJA_IMPORTAR),
  validate(paramsImportacaoLoja, 'params'),
  asyncHandler(controller.obterImportacaoLojas),
);
lojasRouter.get(
  '/importacoes/:importacaoId/relatorio',
  authorize(PERM.LOJA_IMPORTAR),
  validate(paramsImportacaoLoja, 'params'),
  asyncHandler(controller.baixarRelatorioImportacaoLojas),
);

lojasRouter.get(
  '/:id',
  authorize(PERM.LOJA_LISTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.obterLoja),
);
lojasRouter.put(
  '/:id',
  authorize(PERM.LOJA_EDITAR),
  validate(paramsIdSchema, 'params'),
  validate(atualizarLojaSchema),
  asyncHandler(controller.atualizarLoja),
);
lojasRouter.delete(
  '/:id',
  authorize(PERM.LOJA_EXCLUIR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.desativarLoja),
);

// --- produtos --------------------------------------------------------------
export const produtosRouter = Router();

const paramsCodigo = z.object({ codigo: z.string().trim().min(1).max(60) });
const paramsCodigoBarras = z.object({ codigoId: idSchema });
const queryLojaId = z.object({ loja_id: idSchema });

// Rota fixa antes da paramétrica: sem isso, "/resolver" cairia em "/:id".
produtosRouter.get(
  '/resolver/:codigo',
  authorize(PERM.PRODUTO_LISTAR),
  validate(paramsCodigo, 'params'),
  validate(queryLojaId, 'query'),
  asyncHandler(controller.resolverCodigo),
);

// Rota fixa antes da paramétrica, mesmo motivo de "/resolver/:codigo" acima —
// alimenta o seletor de categorias da auditoria cíclica E o filtro de
// categoria do Histórico de Conformidade (indicador.historico_loja, que a
// Diretoria tem sem ter produto.listar). "Categoria" aqui é só um nome de
// classificação (ex. "Perfumaria") — não é dado sensível do jeito que o
// catálogo inteiro é, então não exige a permissão de cadastro.
produtosRouter.get(
  '/categorias',
  asyncHandler(controller.listarCategoriasProdutos),
);

// Resumo do catálogo (topo da aba Produtos).
produtosRouter.get(
  '/resumo',
  authorize(PERM.PRODUTO_LISTAR),
  asyncHandler(controller.resumoProdutos),
);

// Apagar o catálogo INTEIRO é decisão de Administrador (RN-50): `produto.importar`
// sozinho carrega o catálogo, mas não o derruba. A confirmação por total digitado
// é da tela; aqui a regra é o perfil.
produtosRouter.delete(
  '/',
  authorize(PERM.PRODUTO_IMPORTAR),
  exigirPerfil([PERFIS.ADMIN]),
  asyncHandler(controller.apagarCatalogo),
);

// --- importação de SKUs em massa -------------------------------------------
//
// Antes de "/:id" pelo mesmo motivo das duas rotas acima. `produto.importar`
// já existia no catálogo de permissões desde a Fase 1, reservada para isto —
// não é permissão nova, e é DIFERENTE de `produto.criar`: cadastrar um SKU na
// tela e despejar milhares de uma vez têm consequências diferentes se sair
// errado, e o Auditor tem a primeira sem precisar da segunda.
const paramsImportacaoProduto = z.object({ importacaoId: idSchema });
const corpoImportacaoProduto = z.object({ somente_com_estoque: booleanoOpcional });

produtosRouter.get(
  '/importacoes/modelo',
  authorize(PERM.PRODUTO_IMPORTAR),
  asyncHandler(controller.baixarModeloImportacaoProdutos),
);
produtosRouter.post(
  '/importacoes',
  authorize(PERM.PRODUTO_IMPORTAR),
  limiteUpload,
  receberPlanilha('arquivo'),
  validate(corpoImportacaoProduto, 'body'),
  asyncHandler(controller.validarImportacaoProdutos),
);
produtosRouter.post(
  '/importacoes/:importacaoId/confirmar',
  authorize(PERM.PRODUTO_IMPORTAR),
  validate(paramsImportacaoProduto, 'params'),
  asyncHandler(controller.confirmarImportacaoProdutos),
);

produtosRouter.get(
  '/',
  authorize(PERM.PRODUTO_LISTAR),
  validate(listarProdutosSchema, 'query'),
  asyncHandler(controller.listarProdutos),
);
produtosRouter.post(
  '/',
  authorize(PERM.PRODUTO_CRIAR),
  validate(criarProdutoSchema),
  asyncHandler(controller.criarProduto),
);
produtosRouter.get(
  '/:id',
  authorize(PERM.PRODUTO_LISTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.obterProduto),
);
produtosRouter.put(
  '/:id',
  authorize(PERM.PRODUTO_EDITAR),
  validate(paramsIdSchema, 'params'),
  validate(atualizarProdutoSchema),
  asyncHandler(controller.atualizarProduto),
);
produtosRouter.delete(
  '/:id',
  authorize(PERM.PRODUTO_EDITAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.desativarProduto),
);
produtosRouter.post(
  '/:id/codigos-barras',
  authorize(PERM.PRODUTO_EDITAR),
  validate(paramsIdSchema, 'params'),
  validate(codigoBarrasSchema),
  asyncHandler(controller.adicionarCodigoBarras),
);
produtosRouter.delete(
  '/codigos-barras/:codigoId',
  authorize(PERM.PRODUTO_EDITAR),
  validate(paramsCodigoBarras, 'params'),
  asyncHandler(controller.removerCodigoBarras),
);

// --- regionais e marcas ----------------------------------------------------

function routerBasico({
  listar, criar, atualizar,
  criarSchema = cadastroBasicoSchema, atualizarSchema = atualizarBasicoSchema,
}) {
  const router = Router();
  // Antes da fixa gated: regional/marca são catálogos pequenos e sem dado
  // sensível (só nome/código, diferente de lojas — CNPJ/endereço), usados
  // como filtro de apoio em telas de leitura (Dashboard, Central, Histórico
  // de Conformidade). Sem exigir `loja.listar`, para perfis só-leitura
  // (Diretoria) que não têm acesso ao cadastro de Lojas em si continuarem
  // vendo o filtro — mesmo raciocínio de `GET /lojas/minha`. Continua exigindo
  // UMA permissão de leitura de indicadores: quem não usa essas telas não tem
  // por que listar a estrutura comercial da rede.
  router.get(
    '/minhas',
    authorize([PERM.LOJA_LISTAR, PERM.INDICADOR_VISUALIZAR, PERM.INDICADOR_HISTORICO_LOJA]),
    asyncHandler(listar),
  );
  router.get('/', authorize(PERM.LOJA_LISTAR), asyncHandler(listar));
  router.post(
    '/',
    authorize(PERM.LOJA_CRIAR),
    validate(criarSchema),
    asyncHandler(criar),
  );
  router.put(
    '/:id',
    authorize(PERM.LOJA_EDITAR),
    validate(paramsIdSchema, 'params'),
    validate(atualizarSchema),
    asyncHandler(atualizar),
  );
  return router;
}

export const regionaisRouter = routerBasico({
  listar: controller.listarRegionais,
  criar: controller.criarRegional,
  atualizar: controller.atualizarRegional,
  criarSchema: criarRegionalSchema,
  atualizarSchema: atualizarRegionalSchema,
});

export const marcasRouter = routerBasico({
  listar: controller.listarMarcas,
  criar: controller.criarMarca,
  atualizar: controller.atualizarMarca,
});
