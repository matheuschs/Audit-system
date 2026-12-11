import { Router } from 'express';
import { z } from 'zod';

import controller from '../controllers/indicadores.controller.js';
import authorize from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import asyncHandler from '../utils/asyncHandler.js';
import { limiteExport } from '../middlewares/rateLimit.js';
import { PERM } from '../config/constants.js';
import { idSchema } from '../validators/comum.schema.js';
import {
  dashboardExecutivoSchema,
  evolucaoLojaSchema,
  exportarHistoricoSchema,
  historicoConformidadeSchema,
  rankingLojasSchema,
  rankingProdutosSchema,
} from '../validators/indicadores.schema.js';
import { evolucaoConformidadeSchema } from '../validators/rede.schema.js';

/**
 * Dashboard executivo, rankings e evolução (Fase 6, seções 30-33).
 *
 * O painel e os rankings são `indicador.visualizar` — a mesma permissão que
 * já cobre `GET /auditorias/:id/indicadores` desde a Fase 4, só que em rede
 * inteira. O recorte por loja/regional continua vindo do escopo do token
 * (RN-35), não de um parâmetro que o cliente poderia manipular.
 *
 * As rotas de UMA loja (evolução e histórico) aceitam também
 * `indicador.historico_loja`, a permissão estreita do AUDITOR (RN-37): ele
 * lê o histórico das lojas do seu escopo para entrar na auditoria com
 * contexto, sem alcançar o painel executivo nem a comparação entre lojas.
 */

const router = Router();

const paramsLoja = z.object({ lojaId: idSchema });

/** Leitura de uma loja só: quem vê a rede inteira, e quem vê só o seu escopo. */
const VER_HISTORICO_LOJA = [PERM.INDICADOR_VISUALIZAR, PERM.INDICADOR_HISTORICO_LOJA];

router.get(
  '/dashboard/executivo',
  authorize(PERM.INDICADOR_VISUALIZAR),
  validate(dashboardExecutivoSchema, 'query'),
  asyncHandler(controller.dashboardExecutivo),
);

/**
 * Evolução da conformidade da rede no tempo.
 *
 * Mora aqui, e não na Central, por responsabilidade: a Central mostra o
 * número e a variação; a ANÁLISE da série é dos Indicadores. Aceita os
 * mesmos filtros de recorte das demais telas de rede
 * (`validators/rede.schema.js`) para o gráfico contar a história do MESMO
 * recorte que o resto da tela.
 */
router.get(
  '/indicadores/evolucao-conformidade',
  authorize(PERM.INDICADOR_VISUALIZAR),
  validate(evolucaoConformidadeSchema, 'query'),
  asyncHandler(controller.evolucaoConformidade),
);

router.get(
  '/indicadores/ranking-lojas',
  authorize(PERM.INDICADOR_VISUALIZAR),
  validate(rankingLojasSchema, 'query'),
  asyncHandler(controller.rankingLojas),
);

router.get(
  '/indicadores/ranking-produtos',
  authorize(PERM.INDICADOR_VISUALIZAR),
  validate(rankingProdutosSchema, 'query'),
  asyncHandler(controller.rankingProdutos),
);

router.get(
  '/indicadores/evolucao-loja/:lojaId',
  authorize(VER_HISTORICO_LOJA),
  validate(paramsLoja, 'params'),
  validate(evolucaoLojaSchema, 'query'),
  asyncHandler(controller.evolucaoLoja),
);

/**
 * Histórico de conformidade da loja — a leitura ANUAL (seção 32-B).
 *
 * Convive com `evolucao-loja` acima em vez de substituí-la: aquela responde
 * "como esta loja variou de uma auditoria para a outra" (operacional), esta
 * responde "esta loja melhorou ou piorou ao longo dos anos, e em quê"
 * (gerencial). Mesma permissão, mesma base congelada, perguntas diferentes.
 *
 * O recorte por loja continua saindo do escopo do token (RN-35), checado no
 * service antes de qualquer consulta — nunca de um parâmetro do cliente.
 */
router.get(
  '/indicadores/historico-conformidade/:lojaId',
  authorize(VER_HISTORICO_LOJA),
  validate(paramsLoja, 'params'),
  validate(historicoConformidadeSchema, 'query'),
  asyncHandler(controller.historicoConformidade),
);

router.get(
  '/indicadores/historico-conformidade/:lojaId/filtros',
  authorize(VER_HISTORICO_LOJA),
  validate(paramsLoja, 'params'),
  asyncHandler(controller.filtrosHistorico),
);

// Exportar exige a permissão adicional de `relatorio.exportar` — mesmo
// critério dos demais exports: ver na tela e gerar um arquivo que circula
// por e-mail são autorizações diferentes (o Gestor da Loja tem a primeira).
router.get(
  '/indicadores/historico-conformidade/:lojaId/export',
  authorize(PERM.RELATORIO_EXPORTAR),
  limiteExport,
  validate(paramsLoja, 'params'),
  validate(exportarHistoricoSchema, 'query'),
  asyncHandler(controller.exportarHistorico),
);

// Só ADMIN: força o refresh da view fora do gatilho automático do encerramento.
router.post(
  '/indicadores/atualizar-reincidencia',
  authorize(PERM.CONFIGURACAO_EDITAR),
  asyncHandler(controller.atualizarReincidencia),
);

export default router;
