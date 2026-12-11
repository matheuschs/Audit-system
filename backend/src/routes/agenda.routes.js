import { Router } from 'express';

import controller from '../controllers/agenda.controller.js';
import authorize from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERM } from '../config/constants.js';
import { eventosAgendaSchema, resumoAgendaSchema } from '../validators/agenda.schema.js';

/**
 * Agenda de Auditorias (RN-42) — calendário das auditorias programadas.
 *
 * Permissão própria (`agenda.visualizar`), não `auditoria.listar`. Até 18/11/2026
 * o AUDITOR não a tinha; agora todos os perfis a têm, cada um recortado pelo
 * próprio escopo. O recorte por
 * loja/regional continua vindo do escopo do token (RN-35), nunca de um
 * filtro que o cliente possa ampliar.
 */

const router = Router();

router.get(
  '/agenda',
  authorize(PERM.AGENDA_VISUALIZAR),
  validate(eventosAgendaSchema, 'query'),
  asyncHandler(controller.eventos),
);

router.get(
  '/agenda/resumo',
  authorize(PERM.AGENDA_VISUALIZAR),
  validate(resumoAgendaSchema, 'query'),
  asyncHandler(controller.resumo),
);

router.get(
  '/agenda/opcoes',
  authorize(PERM.AGENDA_VISUALIZAR),
  asyncHandler(controller.opcoes),
);

export default router;
