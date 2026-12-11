import { Router } from 'express';

import controller from '../controllers/auth.controller.js';
import authenticate, { exigirSenhaDefinitiva } from '../middlewares/authenticate.js';
import validate from '../middlewares/validate.js';
import { limiteLogin, limiteLoginPorIp, limiteRefresh } from '../middlewares/rateLimit.js';
import asyncHandler from '../utils/asyncHandler.js';
import {
  loginSchema,
  logoutSchema,
  refreshSchema,
  trocarSenhaSchema,
} from '../validators/auth.schema.js';

const router = Router();

router.post(
  '/login',
  limiteLoginPorIp,
  limiteLogin,
  validate(loginSchema),
  asyncHandler(controller.login),
);
router.post('/refresh', limiteRefresh, validate(refreshSchema), asyncHandler(controller.renovar));
router.post('/logout', validate(logoutSchema), asyncHandler(controller.logout));

router.use(authenticate);

// Únicas rotas autenticadas que atendem quem ainda está com senha provisória (o logout é público).
router.get('/me', asyncHandler(controller.eu));
router.post('/trocar-senha', validate(trocarSenhaSchema), asyncHandler(controller.trocarSenha));

router.use(exigirSenhaDefinitiva);
router.post('/logout-all', asyncHandler(controller.logoutTodos));

export default router;
