import { Router } from 'express';

import controller from '../controllers/central.controller.js';
import authorize from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERM } from '../config/constants.js';
import { panoramaCentralSchema } from '../validators/rede.schema.js';

/**
 * Central de Auditoria — a visão executiva, num endpoint só.
 *
 * UM endpoint, e isso é a arquitetura, não uma economia: a Central devolve
 * apenas agregados e amostras curtas, então cabe numa resposta. Tudo que é
 * lista vive na rota do módulo dono (`/auditorias`, `/nao-conformidades`,
 * `/lojas`, `/desempenho/equipe`, `/logs`) — a Central
 * aponta para lá em vez de repetir a consulta.
 *
 * Permissão: `indicador.visualizar` — a MESMA do painel executivo, não uma
 * nova. Ela já separa quem o negócio manda separar (ADMIN, GESTOR_AUDITORIA,
 * GESTOR_LOJA e DIRETORIA têm; o AUDITOR não, e recebe 403 aqui). O recorte
 * por loja/regional continua saindo do escopo do token (RN-35).
 */

const router = Router();

router.get(
  '/central',
  authorize(PERM.INDICADOR_VISUALIZAR),
  validate(panoramaCentralSchema, 'query'),
  asyncHandler(controller.panorama),
);

/**
 * "Prioridades de hoje" — a aba de ação.
 *
 * MESMA permissão e MESMO escopo do panorama, de propósito: é a mesma
 * pergunta ("o que está acontecendo no meu recorte?"), só que respondida item
 * a item em vez de em agregado. Quem não pode ver o Dashboard não pode ver a
 * fila dele, e o AUDITOR continua recebendo 403 nas duas.
 *
 * As AÇÕES de cada item já vêm filtradas pelas permissões do principal
 * (`services/central/prioridades.js`): a tela não decide o que mostrar, ela
 * desenha o que o servidor autorizou.
 */
router.get(
  '/central/prioridades',
  authorize(PERM.INDICADOR_VISUALIZAR),
  validate(panoramaCentralSchema, 'query'),
  asyncHandler(controller.prioridades),
);

export default router;
