import { Router } from 'express';
import { z } from 'zod';

import controller from '../controllers/usuario.controller.js';
import importacaoController from '../controllers/usuarioImportacao.controller.js';
import authorize, { authorizeTodas } from '../middlewares/authorize.js';
import { receberPlanilha } from '../middlewares/upload.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERM } from '../config/constants.js';
import { idSchema, paramsIdSchema } from '../validators/comum.schema.js';
import {
  atualizarUsuarioSchema,
  criarUsuarioSchema,
  listarUsuariosSchema,
  resetarSenhaSchema,
  vincularPerfilSchema,
} from '../validators/usuario.schema.js';
import {
  analisarImportacaoUsuariosSchema,
  confirmarImportacaoUsuariosSchema,
  validarImportacaoUsuariosSchema,
} from '../validators/usuarioImportacao.schema.js';

const router = Router();
const paramsVinculo = z.object({ id: idSchema, vinculoId: idSchema });
const paramsImportacaoUsuario = z.object({ importacaoId: idSchema });

router.get(
  '/perfis',
  authorize(PERM.USUARIO_LISTAR),
  asyncHandler(controller.listarPerfis),
);
router.get(
  '/permissoes',
  authorize(PERM.PERFIL_GERENCIAR),
  asyncHandler(controller.listarPermissoes),
);

// --- importação em massa de usuários ---------------------------------------
//
// Antes de "/:id" pelo mesmo motivo de "/perfis" e "/permissoes" acima.
// Exige AMBAS `usuario.criar` e `perfil.gerenciar`, e não só a primeira: a
// importação decide e concede perfil/escopo por linha, o que hoje só
// `POST /:id/perfis` (perfil.gerenciar) faz para o cadastro individual. Uma
// permissão nova não foi criada porque a combinação já expressa exatamente
// isto — criar usuário E gerenciar o perfil dele.
const podeImportar = authorizeTodas([PERM.USUARIO_CRIAR, PERM.PERFIL_GERENCIAR]);

router.get(
  '/importacoes/modelo',
  podeImportar,
  asyncHandler(importacaoController.baixarModelo),
);
router.post(
  '/importacoes',
  podeImportar,
  receberPlanilha('arquivo'),
  asyncHandler(importacaoController.receber),
);
router.post(
  '/importacoes/:importacaoId/analisar',
  podeImportar,
  validate(paramsImportacaoUsuario, 'params'),
  validate(analisarImportacaoUsuariosSchema),
  asyncHandler(importacaoController.analisar),
);
router.post(
  '/importacoes/:importacaoId/validar',
  podeImportar,
  validate(paramsImportacaoUsuario, 'params'),
  validate(validarImportacaoUsuariosSchema),
  asyncHandler(importacaoController.validar),
);
router.post(
  '/importacoes/:importacaoId/confirmar',
  podeImportar,
  validate(paramsImportacaoUsuario, 'params'),
  validate(confirmarImportacaoUsuariosSchema),
  asyncHandler(importacaoController.confirmar),
);
router.get(
  '/importacoes/:importacaoId',
  podeImportar,
  validate(paramsImportacaoUsuario, 'params'),
  asyncHandler(importacaoController.obter),
);
router.get(
  '/importacoes/:importacaoId/relatorio',
  podeImportar,
  validate(paramsImportacaoUsuario, 'params'),
  asyncHandler(importacaoController.baixarRelatorio),
);
router.get(
  '/importacoes/:importacaoId/credenciais',
  podeImportar,
  validate(paramsImportacaoUsuario, 'params'),
  asyncHandler(importacaoController.baixarCredenciais),
);

router.get(
  '/',
  authorize(PERM.USUARIO_LISTAR),
  validate(listarUsuariosSchema, 'query'),
  asyncHandler(controller.listar),
);

router.post(
  '/',
  authorize(PERM.USUARIO_CRIAR),
  validate(criarUsuarioSchema),
  asyncHandler(controller.criar),
);

router.get(
  '/:id',
  authorize(PERM.USUARIO_LISTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.obter),
);

router.put(
  '/:id',
  authorize(PERM.USUARIO_EDITAR),
  validate(paramsIdSchema, 'params'),
  validate(atualizarUsuarioSchema),
  asyncHandler(controller.atualizar),
);

router.delete(
  '/:id',
  authorize(PERM.USUARIO_EXCLUIR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.desativar),
);

router.post(
  '/:id/perfis',
  authorize(PERM.PERFIL_GERENCIAR),
  validate(paramsIdSchema, 'params'),
  validate(vincularPerfilSchema),
  asyncHandler(controller.vincularPerfil),
);

router.delete(
  '/:id/perfis/:vinculoId',
  authorize(PERM.PERFIL_GERENCIAR),
  validate(paramsVinculo, 'params'),
  asyncHandler(controller.removerVinculo),
);

router.post(
  '/:id/resetar-senha',
  authorize(PERM.USUARIO_RESETAR_SENHA),
  validate(paramsIdSchema, 'params'),
  validate(resetarSenhaSchema),
  asyncHandler(controller.resetarSenha),
);

export default router;
