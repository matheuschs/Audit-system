import { Router } from 'express';

import controller from '../controllers/notificacao.controller.js';
import regraController from '../controllers/notificacaoRegra.controller.js';
import authorize from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERM } from '../config/constants.js';
import {
  idNotificacaoSchema,
  listarNotificacoesSchema,
  preferenciaBodySchema,
  preferenciaCanalParamsSchema,
  preferenciaEventoParamsSchema,
  criarRegraSchema,
  idRegraSchema,
  atualizarRegraSchema,
  testeEmailSchema,
  testeWhatsappSchema,
  listarEnviosSchema,
  resumoEnviosSchema,
  idEnvioSchema,
} from '../validators/notificacao.schema.js';

/**
 * Central de notificações e preferências pessoais.
 *
 * Quase nada aqui tem `authorize(PERM...)`, e isso é deliberado: a caixa de
 * entrada e as preferências são o dado do próprio usuário, como "alterar
 * senha". Exigir permissão significaria que um AUDITOR poderia ser impedido de
 * ver os avisos endereçados a ele — o que não faz sentido nenhum.
 *
 * A proteção não vem de permissão, vem de escopo: o service filtra sempre por
 * `principal.sub` e nunca aceita "de quem" como parâmetro. Um id de outra
 * pessoa na URL devolve 404, não o aviso alheio.
 *
 * As duas exceções são visões administrativas, não pessoais:
 * `POST /verificar` (forçar um ciclo do worker) e o histórico por auditoria
 * (`GET /auditorias/:id/notificacoes`, em `auditorias.routes.js`).
 */

const router = Router();

router.get(
  '/',
  validate(listarNotificacoesSchema, 'query'),
  asyncHandler(controller.listar),
);

// Separado da listagem porque é o que o sino consulta de tempos em tempos:
// só números, sem trazer o conteúdo das notificações junto.
router.get('/contador', asyncHandler(controller.contadores));

router.get('/preferencias', asyncHandler(controller.obterPreferencias));

router.put(
  '/preferencias/canal/:canal',
  validate(preferenciaCanalParamsSchema, 'params'),
  validate(preferenciaBodySchema, 'body'),
  asyncHandler(controller.definirPreferenciaCanal),
);

router.put(
  '/preferencias/evento/:tipo/:canal',
  validate(preferenciaEventoParamsSchema, 'params'),
  validate(preferenciaBodySchema, 'body'),
  asyncHandler(controller.definirPreferenciaEvento),
);

router.post('/marcar-todas-lidas', asyncHandler(controller.marcarTodasLidas));

router.post(
  '/:id/lida',
  validate(idNotificacaoSchema, 'params'),
  asyncHandler(controller.marcarLida),
);

router.post(
  '/verificar',
  authorize(PERM.NOTIFICACAO_VERIFICAR),
  asyncHandler(controller.verificarAgora),
);

// -----------------------------------------------------------------------
// Regras de envio (evento -> quem recebe -> canal) — visão administrativa.
// Todas exigem `notificacao.regras_gerenciar` (só ADMIN por padrão): quem
// recebe mensagem corporativa em nome da empresa não é decisão de
// quem conduz auditorias no dia a dia.
// -----------------------------------------------------------------------

router.get(
  '/regras',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  asyncHandler(regraController.listar),
);

router.post(
  '/regras',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(criarRegraSchema, 'body'),
  asyncHandler(regraController.criar),
);

router.patch(
  '/regras/:id',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(idRegraSchema, 'params'),
  validate(atualizarRegraSchema, 'body'),
  asyncHandler(regraController.atualizar),
);

router.delete(
  '/regras/:id',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(idRegraSchema, 'params'),
  asyncHandler(regraController.remover),
);

router.post(
  '/testes/email',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(testeEmailSchema, 'body'),
  asyncHandler(regraController.testarEmail),
);

router.post(
  '/testes/whatsapp',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(testeWhatsappSchema, 'body'),
  asyncHandler(regraController.testarWhatsapp),
);

router.get(
  '/envios',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(listarEnviosSchema, 'query'),
  asyncHandler(regraController.listarEnvios),
);

router.get(
  '/envios/resumo',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(resumoEnviosSchema, 'query'),
  asyncHandler(regraController.resumoEnvios),
);

router.post(
  '/envios/:id/reenviar',
  authorize(PERM.NOTIFICACAO_REGRAS_GERENCIAR),
  validate(idEnvioSchema, 'params'),
  asyncHandler(regraController.reenviarEnvio),
);

export default router;
