import { Router } from 'express';
import { z } from 'zod';

import controller from '../controllers/auditoria.controller.js';
import contagemController from '../controllers/contagem.controller.js';
import visualCountController from '../controllers/visualCount.controller.js';
import resultadoController from '../controllers/resultado.controller.js';
import tratativaController from '../controllers/tratativa.controller.js';
import encerramentoController from '../controllers/encerramento.controller.js';
import erpController from '../controllers/erp.controller.js';
import notificacaoController from '../controllers/notificacao.controller.js';
import jornadaController from '../controllers/jornada.controller.js';
import authorize, { exigirPerfil } from '../middlewares/authorize.js';
import validate from '../middlewares/validate.js';
import blindCountGuard from '../middlewares/blindCountGuard.js';
import { receberFotoContagem, receberPlanilha } from '../middlewares/upload.js';
import { limiteIA, limiteUpload } from '../middlewares/rateLimit.js';
import { limiteExport, limiteScans } from '../middlewares/rateLimit.js';
import asyncHandler from '../utils/asyncHandler.js';
import { PERFIS, PERM } from '../config/constants.js';
import { idSchema, paramsIdSchema } from '../validators/comum.schema.js';
import {
  areaSchema,
  atualizarAuditoriaSchema,
  criarAuditoriaSchema,
  listarAuditoriasSchema,
  listarOcorrenciasSchema,
  listarLinhasImportacaoSchema,
  listarSnapshotSchema,
  motivoSchema,
  participanteSchema,
  renomearAreaSchema,
  criarSetorNaContagemSchema,
  reordenarAreasSchema,
  validarImportacaoSchema,
  auditoresDoSetorSchema,
  trocarAuditorSchema,
} from '../validators/auditoria.schema.js';
import {
  buscaCatalogoSchema,
  catalogoSchema,
  descartarLeituraRecusadaSchema,
  descartarPendenciaSchema,
  estornoSchema,
  estornoLoteSchema,
  painelContagemSchema,
  finalizarContagemSchema,
  listarItensContagemSchema,
  listarLeiturasRecusadasSchema,
  loteLeiturasRecusadasSchema,
  loteScansSchema,
  pausarContagemSchema,
  vincularLeituraRecusadaSchema,
  vincularPendenciaSchema,
} from '../validators/contagem.schema.js';
import {
  acumuladoSkuVisualSchema,
  analisarFotoSchema,
  confirmarFotoSchema,
  finalizarSkuVisualSchema,
} from '../validators/visualCount.schema.js';
import {
  considerarMovimentacaoSchema,
  listarMovimentacoesSchema,
  listarResultadoSchema,
  movimentacaoSchema,
  recontagemSchema,
  ajusteQuantidadeSchema,
} from '../validators/resultado.schema.js';
import { listarSincronizacoesErpSchema } from '../validators/erp.schema.js';
import {
  encaminharAprovacaoSchema,
  listarEvidenciasSchema,
  reaberturaSchema,
  validarItemSchema,
} from '../validators/tratativa.schema.js';

const router = Router();

const paramsParticipante = z.object({ id: idSchema, participanteId: idSchema });
const paramsArea = z.object({ id: idSchema, areaId: idSchema });
const paramsImportacao = z.object({ id: idSchema, importacaoId: idSchema });
const paramsScan = z.object({ id: idSchema, scanId: idSchema });
const paramsLeituraRecusada = z.object({ id: idSchema, leituraId: idSchema });
const paramsFotoScan = z.object({ id: idSchema, clientUuid: z.string().uuid() });
const corpoFotoScan = z.object({ observacao: z.string().trim().max(500).optional() });
const corpoNotaScan = z.object({
  observacao: z.string().trim().max(500).optional(),
  produto_sugerido_id: idSchema.optional(),
}).refine((c) => c.observacao || c.produto_sugerido_id, {
  message: 'Escreva uma observação ou indique o produto.',
});
const paramsProduto = z.object({ id: idSchema, produtoId: idSchema });
const paramsMovimentacao = z.object({ id: idSchema, movimentacaoId: idSchema });
const paramsEvidencia = z.object({ id: idSchema, evidenciaId: idSchema });
const paramsAnaliseVisual = z.object({ id: idSchema, analiseId: idSchema });

// --- cadastro --------------------------------------------------------------

// Antes de qualquer '/:id' — senão "importacoes" seria lido como id.
router.get(
  '/importacoes/modelo',
  authorize(PERM.AUDITORIA_IMPORTAR),
  asyncHandler(controller.baixarModeloImportacao),
);

// Apagar TODO o histórico de auditorias (RN-68): só o Administrador. Antes de '/:id'.
router.get(
  '/historico/resumo',
  authorize(PERM.AUDITORIA_LISTAR),
  exigirPerfil([PERFIS.ADMIN]),
  asyncHandler(controller.resumoHistorico),
);
router.delete(
  '/historico',
  authorize(PERM.AUDITORIA_LISTAR),
  exigirPerfil([PERFIS.ADMIN]),
  validate(z.object({ confirmar_total: z.coerce.number().int().min(0) })),
  asyncHandler(controller.apagarHistorico),
);

router.get(
  '/',
  authorize(PERM.AUDITORIA_LISTAR),
  validate(listarAuditoriasSchema, 'query'),
  asyncHandler(controller.listar),
);

// Antes de '/:id' — senão "minhas" seria lido como id. Sempre as do próprio
// usuário (nunca de outro): a tela inicial do Auditor.
router.get(
  '/minhas',
  authorize(PERM.AUDITORIA_LISTAR),
  asyncHandler(controller.minhas),
);

router.post(
  '/',
  authorize(PERM.AUDITORIA_CRIAR),
  validate(criarAuditoriaSchema),
  asyncHandler(controller.criar),
);

router.get(
  '/:id',
  authorize(PERM.AUDITORIA_LISTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.obter),
);

router.put(
  '/:id',
  authorize(PERM.AUDITORIA_EDITAR),
  validate(paramsIdSchema, 'params'),
  validate(atualizarAuditoriaSchema),
  asyncHandler(controller.atualizar),
);

router.get(
  '/:id/historico-status',
  authorize(PERM.AUDITORIA_LISTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.historico),
);

// --- equipe e áreas --------------------------------------------------------

router.post(
  '/:id/participantes',
  authorize(PERM.AUDITORIA_EQUIPE),
  validate(paramsIdSchema, 'params'),
  validate(participanteSchema),
  asyncHandler(controller.adicionarParticipante),
);

router.delete(
  '/:id/participantes/:participanteId',
  authorize(PERM.AUDITORIA_EQUIPE),
  validate(paramsParticipante, 'params'),
  asyncHandler(controller.removerParticipante),
);

// Setores livres (03/11/2026): auditor e gestor criam, editam e removem
// setores (`auditoria.setor_gerir`); `auditoria.editar` continua valendo para
// quem já organizava as áreas. A janela de status é do service.
const PODE_GERIR_SETORES = [PERM.AUDITORIA_SETOR_GERIR, PERM.AUDITORIA_EDITAR];

router.post(
  '/:id/areas',
  authorize(PODE_GERIR_SETORES),
  validate(paramsIdSchema, 'params'),
  validate(areaSchema),
  asyncHandler(controller.criarArea),
);

// Reordenar setores (S02) — antes da paramétrica `:areaId` abaixo por
// clareza, mesmo sem colisão real de rota (método e formato diferem).
router.put(
  '/:id/areas/reordenar',
  authorize(PERM.AUDITORIA_EDITAR),
  validate(paramsIdSchema, 'params'),
  validate(reordenarAreasSchema),
  asyncHandler(controller.reordenarAreas),
);

router.put(
  '/:id/areas/:areaId',
  authorize(PODE_GERIR_SETORES),
  validate(paramsArea, 'params'),
  validate(renomearAreaSchema),
  asyncHandler(controller.renomearArea),
);

router.delete(
  '/:id/areas/:areaId',
  authorize(PODE_GERIR_SETORES),
  validate(paramsArea, 'params'),
  asyncHandler(controller.removerArea),
);

// Iniciar a contagem de um setor (S03) — reaproveita `auditoria.contar`, a
// mesma permissão de bipar: não existe (nem deve existir) uma permissão
// dedicada de "iniciar setor" — iniciar é só o sinal visível de que o
// Auditor está prestes a contar aquele setor.
router.post(
  '/:id/areas/:areaId/iniciar',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsArea, 'params'),
  asyncHandler(controller.iniciarArea),
);

router.post(
  '/:id/areas/:areaId/concluir',
  authorize(PERM.AUDITORIA_AREA_CONCLUIR),
  validate(paramsArea, 'params'),
  asyncHandler(controller.concluirArea),
);

// --- setor criado durante a contagem (migration 043) -----------------------
//
// Rota separada de `/:id/areas` de propósito: aquela é planejamento do Gestor
// (`auditoria.editar`, só antes do início), esta é parte do ato de contar
// (`auditoria.contar`, só durante a contagem). Mesma distinção que já separa
// "iniciar setor" de "reordenar setores" — e é o que permite ao Auditor criar
// o setor na frente da gôndola sem lhe dar poder de editar o cabeçalho da
// auditoria.
//
// As sugestões vêm antes da rota de criação por clareza de leitura; não há
// colisão real (métodos e caminhos diferem).
router.get(
  '/:id/setores/sugestoes',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.sugestoesDeSetor),
);

router.post(
  '/:id/setores',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(criarSetorNaContagemSchema),
  asyncHandler(controller.criarSetorNaContagem),
);

// Setores atribuídos (migration 041): quem conta cada setor. Antes do início,
// a lista completa; depois, só a troca de auditor, com motivo na trilha.
router.put(
  '/:id/areas/:areaId/auditores',
  authorize(PERM.AUDITORIA_EQUIPE),
  validate(paramsArea, 'params'),
  validate(auditoresDoSetorSchema),
  asyncHandler(controller.definirAuditoresDoSetor),
);

router.post(
  '/:id/areas/:areaId/trocar-auditor',
  authorize(PERM.AUDITORIA_EQUIPE),
  validate(paramsArea, 'params'),
  validate(trocarAuditorSchema),
  asyncHandler(controller.trocarAuditorDoSetor),
);

// --- ciclo de vida ---------------------------------------------------------

router.post(
  '/:id/agendar',
  authorize(PERM.AUDITORIA_EDITAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.agendar),
);

router.post(
  '/:id/iniciar',
  authorize(PERM.AUDITORIA_INICIAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.iniciar),
);

router.post(
  '/:id/cancelar',
  authorize(PERM.AUDITORIA_CANCELAR),
  validate(paramsIdSchema, 'params'),
  validate(motivoSchema),
  asyncHandler(controller.cancelar),
);

router.get(
  '/:id/pendencias-encerramento',
  authorize(PERM.AUDITORIA_LISTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.pendenciasEncerramento),
);

// --- importação de saldo ---------------------------------------------------

router.get(
  '/:id/importacoes',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.listarImportacoes),
);

router.post(
  '/:id/importacoes',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsIdSchema, 'params'),
  limiteUpload,
  receberPlanilha('arquivo'),
  asyncHandler(controller.enviarArquivo),
);

router.post(
  '/:id/importacoes/:importacaoId/validar',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsImportacao, 'params'),
  validate(validarImportacaoSchema),
  asyncHandler(controller.validarImportacao),
);

router.post(
  '/:id/importacoes/:importacaoId/aplicar',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsImportacao, 'params'),
  asyncHandler(controller.aplicarImportacao),
);

router.get(
  '/:id/importacoes/:importacaoId/ocorrencias',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsImportacao, 'params'),
  validate(listarOcorrenciasSchema, 'query'),
  asyncHandler(controller.listarOcorrencias),
);

router.get(
  '/:id/importacoes/:importacaoId/linhas',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsImportacao, 'params'),
  validate(listarLinhasImportacaoSchema, 'query'),
  asyncHandler(controller.listarLinhasImportacao),
);

// --- integração ERP (Fase 8+, seções 7 e 38) --------------------------------
//
// Saldo e movimentações têm o mesmo destino que os caminhos manuais já
// tinham (snapshot origem 'API', movimentação origem 'ERP') — só a fonte dos
// dados muda. Cada loja liga isto por parâmetro próprio
// (`erp.saldo_via_api_habilitado` / `erp.movimentacao_tempo_real_habilitada`);
// sem o parâmetro ligado, o endpoint responde 422, não 403 — é uma decisão
// de configuração, não de permissão.

router.post(
  '/:id/erp/saldo/sincronizar',
  authorize(PERM.ERP_SINCRONIZAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(erpController.sincronizarSaldo),
);

router.post(
  '/:id/erp/movimentacoes/sincronizar',
  authorize(PERM.ERP_SINCRONIZAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(erpController.sincronizarMovimentacoes),
);

router.get(
  '/:id/erp/sincronizacoes',
  authorize(PERM.ERP_SINCRONIZAR),
  validate(paramsIdSchema, 'params'),
  validate(listarSincronizacoesErpSchema, 'query'),
  asyncHandler(erpController.listarSincronizacoes),
);

// --- notificações de auditoria pendente (Fase 8+) ---------------------------

router.get(
  '/:id/notificacoes',
  authorize(PERM.NOTIFICACAO_VISUALIZAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(notificacaoController.listarDaAuditoria),
);

// --- contagem --------------------------------------------------------------
//
// Todo este bloco passa pelo `blindCountGuard`: nenhuma resposta daqui pode
// conter quantidade esperada, custo, preço ou divergência (RN-07). A barreira
// é da rota, não do perfil — vale inclusive para o gestor, porque a tela de
// contagem é a mesma.
//
// A separação de permissões também é deliberada: o AUDITOR bipa, pausa e
// corrige o próprio erro; quem resolve pendências e encerra a contagem é
// quem responde por ela.

router.get(
  '/:id/contagem',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(painelContagemSchema, 'query'),
  blindCountGuard,
  asyncHandler(contagemController.obterContagem),
);

router.get(
  '/:id/contagem/progresso',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.progresso),
);

router.get(
  '/:id/contagens',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.listarContagens),
);

// Progresso por área ("setor" na UI do Auditor) — alimenta a visão geral de
// setores (S01). Endpoint dedicado, não um campo a mais em `/contagem`: é
// lido antes de a tela de bipagem estar aberta, com cardinalidade diferente
// (uma linha por área, não um agregado só).
router.get(
  '/:id/contagem/areas',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.progressoPorArea),
);

router.post(
  '/:id/contagem/scans',
  authorize(PERM.AUDITORIA_CONTAR),
  limiteScans,
  validate(paramsIdSchema, 'params'),
  validate(loteScansSchema),
  blindCountGuard,
  asyncHandler(contagemController.registrarScans),
);

// Foto obrigatória do produto bipado com código desconhecido. Por
// `client_uuid`, não por id: o aparelho tira a foto offline, antes de saber
// o id que o servidor dará à leitura.
router.post(
  '/:id/contagem/scans/:clientUuid/foto',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsFotoScan, 'params'),
  limiteUpload,
  receberFotoContagem('arquivo'),
  validate(corpoFotoScan),
  blindCountGuard,
  asyncHandler(contagemController.anexarFotoPendencia),
);

// Observação e sugestão do auditor, com ou sem foto: quem conta consegue explicar
// o que leu, mas o vínculo continua sendo do gestor.
router.post(
  '/:id/contagem/scans/:clientUuid/nota',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsFotoScan, 'params'),
  validate(corpoNotaScan),
  blindCountGuard,
  asyncHandler(contagemController.registrarNotaPendencia),
);

router.post(
  '/:id/contagem/estornar',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(estornoSchema),
  blindCountGuard,
  asyncHandler(contagemController.estornar),
);

// "Apagar histórico" (03/11/2026): estorno em lote das leituras de um setor.
router.post(
  '/:id/contagem/estornar-lote',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(estornoLoteSchema),
  blindCountGuard,
  asyncHandler(contagemController.estornarLote),
);

// --- contagem visual por IA (docs/10-contagem-visual-ia.md) ---------------
//
// Só `auditoria.contar` (decisão registrada no documento §10.5): o Auditor
// não tem `evidencia.enviar`, e esta rota não exige — a foto vira evidência
// (escopo SCAN) sem ampliar o que ele pode anexar em tratativa geral.

router.post(
  '/:id/contagem/foto/analisar',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  limiteIA,
  receberFotoContagem('arquivo'),
  validate(analisarFotoSchema),
  blindCountGuard,
  asyncHandler(visualCountController.analisar),
);

router.post(
  '/:id/contagem/foto/:analiseId/confirmar',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsAnaliseVisual, 'params'),
  limiteUpload,
  receberFotoContagem('arquivo'),
  validate(confirmarFotoSchema),
  blindCountGuard,
  asyncHandler(visualCountController.confirmar),
);

router.get(
  '/:id/contagem/foto/acumulado',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(acumuladoSkuVisualSchema, 'query'),
  blindCountGuard,
  asyncHandler(visualCountController.acumuladoDaSku),
);

router.post(
  '/:id/contagem/foto/finalizar-sku',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(finalizarSkuVisualSchema),
  blindCountGuard,
  asyncHandler(visualCountController.finalizarSku),
);

router.post(
  '/:id/contagem/pausar',
  authorize(PERM.AUDITORIA_PAUSAR),
  validate(paramsIdSchema, 'params'),
  validate(pausarContagemSchema),
  blindCountGuard,
  asyncHandler(contagemController.pausar),
);

// Pausa PESSOAL do auditor (migration 042): só quem toca. A pausa da auditoria
// inteira (rotas acima) é do Gestor — o perfil Auditor não tem `auditoria.pausar`.
router.post(
  '/:id/contagem/minha-pausa',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.pausarEu),
);

router.delete(
  '/:id/contagem/minha-pausa',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.retomarEu),
);

router.post(
  '/:id/contagem/retomar',
  authorize(PERM.AUDITORIA_PAUSAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.retomar),
);

router.get(
  '/:id/contagem/recontagem',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.listaRecontagem),
);

router.get(
  '/:id/contagem/meus-itens',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(listarItensContagemSchema, 'query'),
  blindCountGuard,
  asyncHandler(contagemController.meusItens),
);

router.get(
  '/:id/contagem/auditores',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.auditores),
);

router.get(
  '/:id/contagem/catalogo',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(catalogoSchema, 'query'),
  blindCountGuard,
  asyncHandler(contagemController.catalogo),
);

router.get(
  '/:id/contagem/buscar',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  validate(buscaCatalogoSchema, 'query'),
  blindCountGuard,
  asyncHandler(contagemController.buscarNoCatalogo),
);

router.get(
  '/:id/contagem/pendencias',
  authorize(PERM.AUDITORIA_CONTAR),
  validate(paramsIdSchema, 'params'),
  blindCountGuard,
  asyncHandler(contagemController.listarPendencias),
);

router.post(
  '/:id/contagem/pendencias/:scanId/vincular',
  authorize(PERM.AUDITORIA_FINALIZAR_CONTAGEM),
  validate(paramsScan, 'params'),
  validate(vincularPendenciaSchema),
  blindCountGuard,
  asyncHandler(contagemController.vincularPendencia),
);

router.post(
  '/:id/contagem/pendencias/:scanId/descartar',
  authorize(PERM.AUDITORIA_FINALIZAR_CONTAGEM),
  validate(paramsScan, 'params'),
  validate(descartarPendenciaSchema),
  blindCountGuard,
  asyncHandler(contagemController.descartarPendencia),
);

// Leituras que o aparelho teve recusadas em definitivo (RN-70): o aparelho as sobe (`contar`) e o
// gestor lista, vincula a um setor ou descarta com motivo.
router.post(
  '/:id/contagem/leituras-recusadas',
  authorize(PERM.AUDITORIA_CONTAR),
  limiteScans,
  validate(paramsIdSchema, 'params'),
  validate(loteLeiturasRecusadasSchema),
  blindCountGuard,
  asyncHandler(contagemController.enviarLeiturasRecusadas),
);

router.get(
  '/:id/contagem/leituras-recusadas',
  authorize([PERM.AUDITORIA_ANALISAR, PERM.AUDITORIA_FINALIZAR_CONTAGEM]),
  validate(paramsIdSchema, 'params'),
  validate(listarLeiturasRecusadasSchema, 'query'),
  blindCountGuard,
  asyncHandler(contagemController.listarLeiturasRecusadas),
);

router.post(
  '/:id/contagem/leituras-recusadas/:leituraId/vincular',
  authorize([PERM.AUDITORIA_ANALISAR, PERM.AUDITORIA_FINALIZAR_CONTAGEM]),
  validate(paramsLeituraRecusada, 'params'),
  validate(vincularLeituraRecusadaSchema),
  blindCountGuard,
  asyncHandler(contagemController.vincularLeituraRecusada),
);

router.post(
  '/:id/contagem/leituras-recusadas/:leituraId/descartar',
  authorize([PERM.AUDITORIA_ANALISAR, PERM.AUDITORIA_FINALIZAR_CONTAGEM]),
  validate(paramsLeituraRecusada, 'params'),
  validate(descartarLeituraRecusadaSchema),
  blindCountGuard,
  asyncHandler(contagemController.descartarLeituraRecusada),
);

router.post(
  '/:id/finalizar-contagem',
  authorize(PERM.AUDITORIA_FINALIZAR_CONTAGEM),
  validate(paramsIdSchema, 'params'),
  validate(finalizarContagemSchema),
  blindCountGuard,
  asyncHandler(contagemController.finalizarContagem),
);

// --- resultado, divergências e recontagem -----------------------------------
//
// Este bloco NÃO passa pelo blindCountGuard, e isso é deliberado: aqui os
// valores aparecem, porque é o relatório da auditoria. O que mantém a contagem
// cega intacta é a permissão (RN-07/RN-35).
//
// Desde 03/11/2026 o AUDITOR vê as DIVERGÊNCIAS (`auditoria.ajustar_quantidade`,
// decisão do usuário): a recontagem virou a edição da quantidade nesta tela,
// e para editar ele precisa ver saldo, lido e divergência. A tela de contagem
// continua cega — o guard acima segue valendo lá. O resto do relatório
// (resultado completo, timeline, evidências) continua sem ele.

const PODE_LER_RESULTADO = [PERM.AUDITORIA_ANALISAR, PERM.RELATORIO_VISUALIZAR];
const PODE_VER_DIVERGENCIAS = [...PODE_LER_RESULTADO, PERM.AUDITORIA_AJUSTAR_QUANTIDADE];

router.get(
  '/:id/resultado',
  authorize(PODE_LER_RESULTADO),
  validate(paramsIdSchema, 'params'),
  validate(listarResultadoSchema, 'query'),
  asyncHandler(resultadoController.listarResultado),
);

router.get(
  '/:id/divergencias',
  authorize(PODE_VER_DIVERGENCIAS),
  validate(paramsIdSchema, 'params'),
  validate(listarResultadoSchema, 'query'),
  asyncHandler(resultadoController.listarDivergencias),
);

router.get(
  '/:id/divergencias/export.pdf',
  authorize(PODE_VER_DIVERGENCIAS),
  limiteExport,
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.exportarDivergenciasPdf),
);

router.get(
  '/:id/divergencias/resumo',
  authorize(PODE_VER_DIVERGENCIAS),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.resumoDivergencias),
);

router.get(
  '/:id/indicadores',
  authorize([...PODE_VER_DIVERGENCIAS, PERM.INDICADOR_VISUALIZAR]),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.indicadores),
);

// Timeline e replay (Fase 9, seções 11-12) — mesma permissão de resultado:
// RN-07 (contagem cega) exige que o AUDITOR não veja a própria jornada
// detalhada durante a contagem, só quem já pode ler o resultado apurado.
router.get(
  '/:id/jornada/timeline',
  authorize(PODE_LER_RESULTADO),
  validate(paramsIdSchema, 'params'),
  asyncHandler(jornadaController.timeline),
);

router.get(
  '/:id/itens/:produtoId',
  authorize(PODE_VER_DIVERGENCIAS),
  validate(paramsProduto, 'params'),
  asyncHandler(resultadoController.obterItem),
);

// Recontagem por edição (03/11/2026): a quantidade de um SKU corrigida na tela
// de divergências. Grava um ajuste (as leituras não mudam) e recalcula.
router.put(
  '/:id/itens/:produtoId/quantidade',
  authorize([PERM.AUDITORIA_AJUSTAR_QUANTIDADE, PERM.AUDITORIA_ANALISAR]),
  validate(paramsProduto, 'params'),
  validate(ajusteQuantidadeSchema),
  asyncHandler(resultadoController.ajustarQuantidade),
);

// Setores contados na contagem normal: a lista de onde a recontagem pode dizer que achou o produto.
router.get(
  '/:id/divergencias/setores',
  authorize(PODE_VER_DIVERGENCIAS),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.setoresContados),
);

router.get(
  '/:id/mapeamento',
  authorize(PODE_VER_DIVERGENCIAS),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.obterMapeamento),
);

router.get(
  '/:id/mapeamento.xlsx',
  authorize(PODE_VER_DIVERGENCIAS),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.baixarMapeamento),
);

// Planilha de lançamento para o ERP externo: só com a auditoria finalizada.
router.get(
  '/:id/lancamento.csv',
  authorize(PERM.RELATORIO_EXPORTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.baixarLancamento),
);

router.post(
  '/:id/recalcular',
  authorize(PERM.AUDITORIA_RECALCULAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.recalcular),
);

router.get(
  '/:id/recontagem/previa',
  authorize(PERM.AUDITORIA_RECONTAGEM),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.previaRecontagem),
);

router.post(
  '/:id/recontagem',
  authorize(PERM.AUDITORIA_RECONTAGEM),
  validate(paramsIdSchema, 'params'),
  validate(recontagemSchema),
  asyncHandler(resultadoController.gerarRecontagem),
);

router.post(
  '/:id/analisar',
  authorize(PERM.AUDITORIA_ANALISAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(resultadoController.analisar),
);

// --- movimentações durante a auditoria (RN-15) ------------------------------

router.get(
  '/:id/movimentacoes',
  authorize([...PODE_LER_RESULTADO, PERM.MOVIMENTACAO_REGISTRAR]),
  validate(paramsIdSchema, 'params'),
  validate(listarMovimentacoesSchema, 'query'),
  asyncHandler(resultadoController.listarMovimentacoes),
);

router.post(
  '/:id/movimentacoes',
  authorize(PERM.MOVIMENTACAO_REGISTRAR),
  validate(paramsIdSchema, 'params'),
  validate(movimentacaoSchema),
  asyncHandler(resultadoController.registrarMovimentacao),
);

router.patch(
  '/:id/movimentacoes/:movimentacaoId',
  authorize(PERM.MOVIMENTACAO_REGISTRAR),
  validate(paramsMovimentacao, 'params'),
  validate(considerarMovimentacaoSchema),
  asyncHandler(resultadoController.considerarMovimentacao),
);

// --- justificativas (RN-27/28/29) -------------------------------------------
//
// Registrar e avaliar são permissões DELIBERADAMENTE separadas, e atribuídas
// a perfis diferentes desde a Fase 1: quem explica uma divergência (o Gestor
// da Loja, mais perto da realidade física) não é quem aprova a própria
// explicação — essa separação de funções é o ponto, não um descuido.

router.get(
  '/:id/itens/:produtoId/justificativas',
  authorize(PODE_LER_RESULTADO),
  validate(paramsProduto, 'params'),
  asyncHandler(tratativaController.listarJustificativas),
);







router.post(
  '/:id/itens/:produtoId/validar',
  authorize(PERM.AUDITORIA_ANALISAR),
  validate(paramsProduto, 'params'),
  validate(validarItemSchema),
  asyncHandler(tratativaController.validarItem),
);

// --- evidências (RN-28) ------------------------------------------------------

router.get(
  '/:id/evidencias',
  authorize(PODE_LER_RESULTADO),
  validate(paramsIdSchema, 'params'),
  validate(listarEvidenciasSchema, 'query'),
  asyncHandler(tratativaController.listarEvidencias),
);

router.get(
  '/:id/evidencias/arquivo-zip',
  authorize(PODE_LER_RESULTADO),
  validate(paramsIdSchema, 'params'),
  asyncHandler(tratativaController.baixarEvidenciasZip),
);




router.get(
  '/:id/evidencias/:evidenciaId/arquivo',
  authorize(PODE_LER_RESULTADO),
  validate(paramsEvidencia, 'params'),
  asyncHandler(tratativaController.baixarEvidencia),
);


// --- encerramento (RN-30/31) -------------------------------------------------
//
// 18/11/2026: justificativa da loja, evidência e aprovação saíram do sistema. As
// rotas de escrita foram removidas; as de leitura ficam para o histórico das
// auditorias antigas.

// 18/11/2026: finalizar direto, sem justificativa nem aprovação. Auditor e
// Gestor de Auditoria; mesmo encerramento transacional da última aprovação.
router.post(
  '/:id/finalizar',
  authorize(PERM.AUDITORIA_FINALIZAR),
  validate(paramsIdSchema, 'params'),
  validate(encaminharAprovacaoSchema),
  asyncHandler(encerramentoController.finalizar),
);



router.get(
  '/:id/aprovacoes',
  authorize(PODE_LER_RESULTADO),
  validate(paramsIdSchema, 'params'),
  asyncHandler(encerramentoController.listarAprovacoes),
);


// --- reabertura (RN-33) ------------------------------------------------------
//
// `auditoria.reabrir` não está no perfil Gestor de Auditoria por padrão —
// reabrir desfaz uma prova, e isso é decisão de quem administra o sistema.

router.get(
  '/:id/reaberturas',
  authorize(PODE_LER_RESULTADO),
  validate(paramsIdSchema, 'params'),
  asyncHandler(encerramentoController.listarReaberturas),
);

router.post(
  '/:id/reabrir',
  authorize(PERM.AUDITORIA_REABRIR),
  validate(paramsIdSchema, 'params'),
  validate(reaberturaSchema),
  asyncHandler(encerramentoController.reabrir),
);

// --- snapshot --------------------------------------------------------------
//
// Nota de contagem cega (RN-07): estas rotas expõem quantidade e custo. Em
// EM_CONTAGEM/EM_RECONTAGEM o controller consulta `saldoVisivel` (status +
// perfil): o Auditor recebe 403 `SALDO_OCULTO` nos itens e só `total_skus` no
// resumo. O `blindCountGuard` acima cobre o outro lado: as telas de contagem.

router.get(
  '/:id/snapshot/resumo',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsIdSchema, 'params'),
  asyncHandler(controller.resumoSnapshot),
);

router.get(
  '/:id/snapshot',
  authorize(PERM.AUDITORIA_IMPORTAR),
  validate(paramsIdSchema, 'params'),
  validate(listarSnapshotSchema, 'query'),
  asyncHandler(controller.listarSnapshot),
);

export default router;
