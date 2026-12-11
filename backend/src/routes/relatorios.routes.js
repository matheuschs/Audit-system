import { Router } from 'express';

import controller from '../controllers/relatorios.controller.js';
import authorize from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { limiteExport } from '../middlewares/rateLimit.js';
import { PERM } from '../config/constants.js';
import { paramsIdSchema } from '../validators/comum.schema.js';
import { exportarDivergenciasSchema, exportarRelatorioSchema } from '../validators/relatorios.schema.js';

/**
 * Relatório final de uma auditoria e exportação de divergências em rede
 * (Fase 6, seção 39). Visualizar exige `relatorio.visualizar`; exportar um
 * arquivo — que sai da tela e vira algo que circula por e-mail — exige a
 * permissão adicional `relatorio.exportar` (não está no perfil Gestor da
 * Loja por padrão).
 */

const router = Router();

router.get(
  '/relatorios/auditoria/:id',
  authorize(PERM.RELATORIO_VISUALIZAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.relatorioAuditoria),
);

router.get(
  '/relatorios/auditoria/:id/export',
  authorize(PERM.RELATORIO_EXPORTAR),
  limiteExport,
  validate(paramsIdSchema, 'params'),
  validate(exportarRelatorioSchema, 'query'),
  asyncHandler(controller.exportarRelatorioAuditoria),
);

router.get(
  '/relatorios/divergencias/export',
  authorize(PERM.RELATORIO_EXPORTAR),
  limiteExport,
  validate(exportarDivergenciasSchema, 'query'),
  asyncHandler(controller.exportarDivergencias),
);

export default router;
