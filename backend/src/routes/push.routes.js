import { Router } from 'express';

import controller from '../controllers/push.controller.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { inscricaoPushSchema, cancelarPushSchema } from '../validators/push.schema.js';

/**
 * Push web (Fase 8+) — auto-serviço, sem `authorize(PERM.*)`: qualquer
 * usuário autenticado gerencia a própria inscrição, mesma lógica de
 * `/auth/trocar-senha`. Nada aqui expõe ou altera dado de outro usuário —
 * `req.principal.sub` é sempre o dono.
 */

const router = Router();

router.get('/chave-publica', asyncHandler(controller.chavePublica));

router.post(
  '/subscricoes',
  validate(inscricaoPushSchema),
  asyncHandler(controller.inscrever),
);

router.delete(
  '/subscricoes',
  validate(cancelarPushSchema),
  asyncHandler(controller.cancelar),
);

export default router;
