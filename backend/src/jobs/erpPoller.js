import env from '../config/env.js';
import { getLogger } from '../config/logger.js';
import auditoriaRepo from '../repositories/auditoria.repository.js';
import erpMovimentacaoService from '../services/erp/erpMovimentacaoService.js';
import { STATUS_EDITAVEIS } from '../services/calculo/movimentacaoService.js';

/**
 * Poller de movimentações em tempo real (seção 38).
 *
 * O projeto nunca teve infraestrutura de job/agendador (a Fase 6 optou
 * deliberadamente por não criar uma só para a materialized view de
 * reincidência). Um `setInterval` de processo único é proporcional aqui pelo
 * mesmo motivo: uma auditoria já dura dias, não faz sentido nenhum "tempo
 * real" ser mais frequente que minutos, e não há necessidade de um worker
 * separado para isto.
 *
 * Cada auditoria elegível é sincronizada de forma independente — uma falha
 * numa (ERP fora do ar, produto sem cadastro) não impede as outras, e nunca
 * derruba o processo: é best-effort, o mesmo padrão já usado pela Fase 6 para
 * atualizar `mv_divergencias_confirmadas` fora da transação de encerramento.
 */

let temporizador = null;

export function iniciar() {
  if (!env.ERP_POLL_ENABLED || temporizador) return;

  const logger = getLogger();
  temporizador = setInterval(() => executarCiclo(logger), env.ERP_POLL_INTERVAL_MS);
  temporizador.unref?.();
  logger.info({ intervaloMs: env.ERP_POLL_INTERVAL_MS }, 'poller de movimentações ERP iniciado');
}

export function parar() {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}

async function executarCiclo(logger) {
  let auditorias;
  try {
    auditorias = await auditoriaRepo.listarElegiveisErp(STATUS_EDITAVEIS);
  } catch (erro) {
    logger.error({ erro }, 'poller ERP: falha ao listar auditorias elegíveis');
    return;
  }

  for (const auditoria of auditorias) {
    try {
      const resultado = await erpMovimentacaoService.executar(auditoria, {
        autor: { id: null, nome: 'Integração ERP (automático)' },
      });
      if (resultado.processadas) {
        logger.info(
          { auditoriaId: auditoria.id, ...resultado },
          'poller ERP: movimentações sincronizadas',
        );
      }
    } catch (erro) {
      // ERP_MOVIMENTACAO_DESABILITADA é o caso comum (a maioria das lojas não
      // liga o parâmetro) — não é falha, não precisa virar log de erro.
      if (erro.codigo === 'ERP_MOVIMENTACAO_DESABILITADA') continue;
      logger.warn({ erro, auditoriaId: auditoria.id }, 'poller ERP: falha ao sincronizar movimentações');
    }
  }
}

export default { iniciar, parar };
