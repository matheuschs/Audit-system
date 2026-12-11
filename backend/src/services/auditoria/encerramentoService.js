import { montarRelatorioFinal } from '../notificacao/relatorioFinal.js';
import { withTransaction } from '../../config/database.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import contagemRepo from '../../repositories/contagem.repository.js';
import scanRepo from '../../repositories/scan.repository.js';
import leituraRecusadaRepo from '../../repositories/leituraRecusada.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import indicadorRepo from '../../repositories/indicador.repository.js';
import reaberturaRepo from '../../repositories/reabertura.repository.js';
import painelRepo from '../../repositories/painelIndicadores.repository.js';
import cacheService from '../cache/cacheService.js';
import { getLogger } from '../../config/logger.js';
import { consolidar } from '../calculo/acuracidade.js';
import auditoriaService from './auditoriaService.js';
import guards, { pendenciaError } from './guards.js';
import statusMachine, { STATUS } from './statusMachine.js';

/**
 * O critério de encerramento inteiro (RN-30) e o próprio encerramento (RN-31).
 *
 * `avaliarPendencias` é a checagem; `executar` é a ação. Os dois moram no
 * mesmo módulo porque precisam concordar byte a byte sobre o que falta — a
 * tela de "pendências de encerramento" e o encerramento de verdade usam
 * exatamente a mesma função, não duas implementações que podem divergir.
 *
 * Cada campo é lido **sequencialmente**, mesmo quando um `client` de
 * transação está disponível: uma conexão do PostgreSQL executa uma query por
 * vez, e `Promise.all` sobre o mesmo client empilha os comandos no driver em
 * vez de paralelizar.
 */

export async function avaliarPendencias(auditoriaId, { client } = {}) {
  const opcoes = { client };
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId, opcoes);

  const contagensAbertas = await contagemRepo.contagensAbertas(auditoriaId, opcoes);
  const contadoresResultado = await resultadoRepo.contadores(auditoriaId, opcoes);
  const pendenciasLeitura = await scanRepo.contarPendenciasAuditoria(auditoriaId, opcoes);
  const leiturasRecusadas = await leituraRecusadaRepo.contarAbertas(auditoriaId, opcoes);

  // 18/11/2026: justificativa e aprovação não fazem mais parte do encerramento —
  // só a contagem (nada aberto, nada sem consenso, nenhuma leitura sem tratativa).
  const pendencias = guards.podeFinalizarAuditoria({
    contagensAbertas,
    itensSemValidacao: contadoresResultado?.sem_consenso ?? 0,
    pendenciasLeitura,
    leiturasRecusadas,
  });

  return { auditoria, pendencias };
}

/**
 * Encerramento transacional (RN-31): valida → congela resultado → materializa
 * indicadores → grava status → grava histórico. Tudo dentro da transação já
 * aberta por quem chama (a última aprovação); falhar em qualquer etapa
 * desfaz tudo — nunca existe auditoria meio finalizada.
 *
 * "Congela resultado" não precisa de um passo explícito aqui: é o próprio
 * trigger `resultado_imutavel_pos_encerramento`, que passa a recusar
 * qualquer alteração assim que o status muda para `FINALIZADA` — a última
 * coisa que `statusMachine.transicionar` faz nesta transação.
 */
export async function executar(client, { auditoriaId, autor, justificativa }) {
  const { auditoria, pendencias } = await avaliarPendencias(auditoriaId, { client });
  if (pendencias.length) throw pendenciaError(pendencias);

  const itens = await resultadoRepo.itensParaIndicadores(auditoriaId, { client });
  const consolidado = consolidar(itens);
  const resumoContagem = await contagemRepo.resumoParaIndicadores(auditoriaId, { client });

  // A ordem importa: os indicadores são gravados ENQUANTO o status ainda é o
  // anterior (AGUARDANDO_APROVACAO). É esse instante — antes do UPDATE de
  // status — que o trigger de imutabilidade enxerga como "ainda não
  // finalizada" e permite a escrita. Depois desta linha, a mesma tabela
  // recusa até uma segunda tentativa de gravar o mesmo instantâneo.
  await indicadorRepo.materializar(
    auditoriaId,
    { ...consolidado, ...resumoContagem },
    { client },
  );

  // Reincidência (RN-26) não é materializada aqui: a Fase 6 traz a view
  // dedicada (`mv_produto_reincidencia`) para o dashboard. O dado para
  // calculá-la já está gravado — auditoria_itens_resultado.classificacao por
  // loja e data — e pode ser consultado ao vivo até lá.

  // Achado real: AUDITORIA_FINALIZADA lê `ctx.apuracao.{total,divergentes,
  // indice_divergencia,valor_divergencia}`, mas nada passava esse contexto —
  // o e-mail/WhatsApp de conclusão sempre mostrava zeros. `resumoParaNotificacao`
  // já existe (mesma consulta que `cicloVidaService` usa para o evento de
  // contagem finalizada), só faltava chamá-la aqui também.
  const apuracaoNotificacao = await resultadoRepo.resumoParaNotificacao(auditoriaId, { client });

  await statusMachine.transicionar(client, {
    auditoria,
    statusNovo: STATUS.FINALIZADA,
    autor,
    metadados: {
      total_skus: consolidado.total_skus,
      skus_divergentes: consolidado.skus_divergentes,
      acuracidade_sku: consolidado.acuracidade_sku,
    },
    contextoNotificacao: {
      apuracao: apuracaoNotificacao,
      relatorio: await montarRelatorioFinal(auditoriaId, consolidado, { client }),
    },
    camposExtras: justificativa ? { justificativa_encerramento: justificativa } : {},
  });

  // Se esta auditoria já havia sido reaberta e está sendo reencerrada, a
  // reabertura correspondente ganha a data em que o ciclo se fechou de novo.
  const reaberturaAberta = await reaberturaRepo.abertaAtual(auditoriaId, { client });
  if (reaberturaAberta) {
    await reaberturaRepo.marcarReencerrada(reaberturaAberta.id, { client });
  }

  return { indicadores: consolidado };
}

/** Status de onde a auditoria pode ser finalizada: o fim da contagem ou da recontagem. */
const STATUS_FINALIZAVEIS = [STATUS.CONTAGEM_FINALIZADA, STATUS.EM_ANALISE];

/**
 * "Finalizar auditoria" (18/11/2026). Sem justificativa da loja e sem aprovação:
 * encerrada a contagem/recontagem, o Auditor ou o Gestor de Auditoria fecha a
 * auditoria. Mesmo encerramento transacional de sempre (`executar`).
 */
export async function finalizar(auditoriaId, { justificativa } = {}, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  if (!STATUS_FINALIZAVEIS.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'STATUS_NAO_PERMITE',
      `Auditoria em ${auditoria.status} não pode ser finalizada agora.`,
      { status: auditoria.status },
    );
  }
  if (!auditoria.snapshot_id) {
    throw new RegraNegocioError(
      'SEM_SALDO',
      'Importe o saldo de estoque: é com ele que o resultado da auditoria é apurado.',
    );
  }

  const finalizada = await withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');
    if (!STATUS_FINALIZAVEIS.includes(travada.status)) {
      throw new RegraNegocioError('STATUS_NAO_PERMITE', `Auditoria em ${travada.status} não pode ser finalizada agora.`);
    }
    await executar(client, { auditoriaId, autor, justificativa: justificativa?.trim() || undefined });
    return auditoriaRepo.buscarPorId(auditoriaId, { client });
  });

  // Mesmo pós-encerramento que a última aprovação fazia: fora da transação, de
  // propósito — o refresh da view não segura o COMMIT e uma falha aqui não
  // desfaz o encerramento. Sem isto, reincidência e ranking de produtos (que leem
  // `mv_divergencias_confirmadas`) e os painéis em cache ficariam desatualizados.
  try {
    await painelRepo.atualizarDivergenciasConfirmadas();
  } catch (erro) {
    getLogger().warn({ erro, auditoriaId }, 'falha ao atualizar mv_divergencias_confirmadas');
  } finally {
    // Depois do refresh (ou da falha dele): a invalidação do COMMIT pode ter sido recachada com a
    // view velha, e a view alimenta reincidência e ranking de produtos.
    await cacheService.invalidarDerivadosDeAuditoria();
  }

  return finalizada;
}

export default { avaliarPendencias, executar, finalizar };
