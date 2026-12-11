import { Router } from 'express';

import controller from '../controllers/auditLog.controller.js';
import authorize, { exigirPerfil } from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { limiteExport } from '../middlewares/rateLimit.js';
import { PERFIS, PERM } from '../config/constants.js';
import { paramsIdSchema } from '../validators/comum.schema.js';
import {
  exportarLogsSchema,
  listarLogsSchema,
  resumoLogsSchema,
} from '../validators/auditLog.schema.js';

/**
 * Trilha de auditoria do sistema (seção 42).
 *
 * Todas as rotas exigem `log.visualizar` — permissão que existia no catálogo
 * desde a Fase 1 e que, até aqui, nenhuma rota consumia: a trilha era gravada
 * fielmente e não havia por onde lê-la.
 *
 * Exclusiva do ADMIN: além da permissão, a rota exige o PERFIL — se alguém
 * devolver `log.visualizar` a outro perfil, a trilha continua fechada.
 *
 * Só GET, de propósito. Não existe rota de escrita porque não existe operação
 * de escrita: a trilha é histórico, não cadastro (seções 10 e 17).
 */

const router = Router();

router.use(exigirPerfil(PERFIS.ADMIN), authorize(PERM.LOG_VISUALIZAR));

// Antes de '/:id' — senão "resumo" e "catalogo" seriam lidos como id.
router.get('/resumo', validate(resumoLogsSchema, 'query'), asyncHandler(controller.resumo));
router.get('/catalogo', asyncHandler(controller.catalogo));
router.get(
  '/export',
  // Mesmo limite dos relatórios: exportação é a operação mais cara da API e
  // aqui ela varre a tabela que mais cresce no sistema.
  limiteExport,
  validate(exportarLogsSchema, 'query'),
  asyncHandler(controller.exportar),
);

router.get('/', validate(listarLogsSchema, 'query'), asyncHandler(controller.listar));
router.get('/:id', validate(paramsIdSchema, 'params'), asyncHandler(controller.obter));

export default router;
