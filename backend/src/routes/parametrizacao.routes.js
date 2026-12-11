import { Router } from 'express';
import { z } from 'zod';

import controller from '../controllers/parametrizacao.controller.js';
import authorize, { exigirPerfil } from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERFIS, PERM } from '../config/constants.js';
import { paramsIdSchema } from '../validators/comum.schema.js';
import {
  atualizarCriticidadeSchema,
  atualizarMotivoSchema,
  criarCriticidadeSchema,
  criarMotivoSchema,
  definirConfiguracaoSchema,
  listarConfiguracoesSchema,
} from '../validators/cadastro.schema.js';

// --- configurações ---------------------------------------------------------
// Exclusivas do ADMIN (ver e editar). O perfil é exigido além da permissão,
// para a tela continuar fechada mesmo que a permissão volte a outro perfil.
export const configuracoesRouter = Router();

configuracoesRouter.use(exigirPerfil(PERFIS.ADMIN));

configuracoesRouter.get(
  '/',
  authorize(PERM.CONFIGURACAO_LISTAR),
  validate(listarConfiguracoesSchema, 'query'),
  asyncHandler(controller.listarConfiguracoes),
);

configuracoesRouter.put(
  '/:chave',
  authorize(PERM.CONFIGURACAO_EDITAR),
  validate(z.object({ chave: z.string().trim().min(3).max(80) }), 'params'),
  validate(definirConfiguracaoSchema),
  asyncHandler(controller.definirConfiguracao),
);

// --- criticidades ----------------------------------------------------------
export const criticidadesRouter = Router();

criticidadesRouter.get(
  '/',
  // Toda tela que mostra divergência precisa das cores e faixas, então a
  // leitura acompanha a permissão de auditoria, não a de configuração.
  authorize([PERM.CONFIGURACAO_LISTAR, PERM.AUDITORIA_LISTAR]),
  asyncHandler(controller.listarCriticidades),
);
criticidadesRouter.post(
  '/',
  authorize(PERM.CRITICIDADE_GERENCIAR),
  validate(criarCriticidadeSchema),
  asyncHandler(controller.criarCriticidade),
);
criticidadesRouter.put(
  '/:id',
  authorize(PERM.CRITICIDADE_GERENCIAR),
  validate(paramsIdSchema, 'params'),
  validate(atualizarCriticidadeSchema),
  asyncHandler(controller.atualizarCriticidade),
);

// --- motivos ---------------------------------------------------------------
export const motivosRouter = Router();

motivosRouter.get(
  '/',
  // `justificativa.registrar` saiu daqui em 18/11/2026 (ninguém mais a tem).
  authorize([PERM.CONFIGURACAO_LISTAR, PERM.AUDITORIA_LISTAR]),
  asyncHandler(controller.listarMotivos),
);
motivosRouter.post(
  '/',
  authorize(PERM.MOTIVO_GERENCIAR),
  validate(criarMotivoSchema),
  asyncHandler(controller.criarMotivo),
);
motivosRouter.put(
  '/:id',
  authorize(PERM.MOTIVO_GERENCIAR),
  validate(paramsIdSchema, 'params'),
  validate(atualizarMotivoSchema),
  asyncHandler(controller.atualizarMotivo),
);

// --- motivos de devolução/reprovação de etapa -------------------------------
// Domínio à parte de `motivosRouter` acima (aquele é motivo de divergência
// de item; este é motivo de decisão de etapa, T32). Só leitura por ora —
// sem CRUD porque nenhuma tela deste redesenho gerencia esses motivos.
export const motivosDevolucaoRouter = Router();

motivosDevolucaoRouter.get(
  '/',
  // `auditoria.aprovar` saiu daqui em 18/11/2026 (ninguém mais a tem).
  authorize(PERM.CONFIGURACAO_LISTAR),
  asyncHandler(controller.listarMotivosDevolucao),
);
