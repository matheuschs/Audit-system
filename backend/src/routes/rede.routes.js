import { Router } from 'express';

import controller from '../controllers/rede.controller.js';
import authorize from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERM } from '../config/constants.js';
import {
  listarNaoConformidadeSchema,
  lojasNaoConformidadeSchema,
  panoramaNaoConformidadeSchema,
} from '../validators/rede.schema.js';

/**
 * Não Conformidades — a tela de rede que faltava.
 *
 * Até aqui divergência e tratativa só existiam DENTRO de uma auditoria
 * (`/auditorias/:id/divergencias`). Quem precisava da pergunta atravessada —
 * "quais tratativas estão atrasadas em toda a minha regional?" — não tinha
 * para onde ir, e por isso a Central tinha acabado virando essa tela. Estas
 * rotas devolvem essa responsabilidade a um módulo próprio, e a Central passa
 * a só apontar para cá.
 *
 * `PODE_LER_RESULTADO` é a MESMA permissão das rotas de resultado por
 * auditoria — nenhuma permissão nova. O perfil AUDITOR não tem nenhuma das
 * duas e recebe 403 aqui, no servidor; o recorte por loja/regional continua
 * saindo do escopo do token (RN-35), aplicado no WHERE de toda consulta.
 *
 * Todas são de LEITURA. Nenhuma ação de tratativa é duplicada aqui: cada
 * linha aponta para a tela da auditoria, que é onde justificar, anexar
 * evidência e avaliar já funciona desde a Fase 5.
 */

const router = Router();

const PODE_LER_RESULTADO = [PERM.AUDITORIA_ANALISAR, PERM.RELATORIO_VISUALIZAR];

router.get(
  '/nao-conformidades',
  authorize(PODE_LER_RESULTADO),
  validate(listarNaoConformidadeSchema, 'query'),
  asyncHandler(controller.listarNaoConformidades),
);

/** Uma linha por loja do escopo, com a última auditoria finalizada (aba Conformidade). */
router.get(
  '/nao-conformidades/lojas',
  authorize(PODE_LER_RESULTADO),
  validate(lojasNaoConformidadeSchema, 'query'),
  asyncHandler(controller.lojasNaoConformidades),
);

/** Resumo + causas + reincidência: o cabeçalho analítico da página. */
router.get(
  '/nao-conformidades/panorama',
  authorize(PODE_LER_RESULTADO),
  validate(panoramaNaoConformidadeSchema, 'query'),
  asyncHandler(controller.panoramaNaoConformidades),
);

export default router;