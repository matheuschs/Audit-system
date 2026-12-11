import env from '../config/env.js';
import { getLogger } from '../config/logger.js';
import eventoService from '../services/notificacao/eventoService.js';
import canalWorker from '../services/notificacao/canalWorker.js';

/**
 * Worker de notificações — dois ritmos, um processo.
 *
 * Mesmo desenho do poller de ERP (`erpPoller.js`): `setInterval` de processo
 * único, sem worker separado. O projeto nunca teve infraestrutura de job
 * dedicada e criar uma só para isto seria desproporcional; a fila real é a
 * tabela `notificacao_envios`, que dá durabilidade sem nenhum serviço a mais.
 *
 * Os dois ritmos existem porque são dois trabalhos com urgências diferentes:
 *
 * · DETECÇÃO (`NOTIFICACAO_POLL_INTERVAL_MS`, 1h) procura condições medidas em
 *   DIAS — auditoria que passou da data, contagem que não anda. Varrer isso de
 *   minuto em minuto seria puro desperdício de banco.
 *
 * · ENTREGA (`NOTIFICACAO_ENVIO_INTERVAL_MS`, 30s) drena a fila. Aqui a pressa
 *   é real: uma divergência crítica emitida agora não pode esperar até a
 *   próxima varredura horária para virar WhatsApp. A consulta é barata — um
 *   índice parcial só das linhas pendentes.
 *
 * Um ciclo nunca começa antes de o anterior terminar (a trava `emCiclo`): sem
 * isso, um provedor lento faria os ciclos se empilharem e o mesmo lote ser
 * disputado por várias execuções.
 */

let temporizadorDeteccao = null;
let temporizadorEntrega = null;
let entregaEmCiclo = false;

export function iniciar() {
  if (!env.NOTIFICACAO_POLL_ENABLED || temporizadorDeteccao) return;

  const logger = getLogger();

  temporizadorDeteccao = setInterval(
    () => detectar(logger), env.NOTIFICACAO_POLL_INTERVAL_MS,
  );
  temporizadorDeteccao.unref?.();

  temporizadorEntrega = setInterval(
    () => entregar(logger), env.NOTIFICACAO_ENVIO_INTERVAL_MS,
  );
  temporizadorEntrega.unref?.();

  logger.info(
    {
      deteccaoMs: env.NOTIFICACAO_POLL_INTERVAL_MS,
      entregaMs: env.NOTIFICACAO_ENVIO_INTERVAL_MS,
      email: env.EMAIL_DRIVER,
      whatsapp: env.WHATSAPP_DRIVER,
    },
    'worker de notificações iniciado',
  );
}

export function parar() {
  if (temporizadorDeteccao) clearInterval(temporizadorDeteccao);
  if (temporizadorEntrega) clearInterval(temporizadorEntrega);
  temporizadorDeteccao = null;
  temporizadorEntrega = null;
}

async function detectar(logger) {
  try {
    const resultado = await eventoService.verificarPendencias({ logger });
    if (resultado.criadas || resultado.falhas) {
      logger.info(resultado, 'notificações: detecção concluída');
    }
  } catch (erro) {
    logger.error({ erro }, 'notificações: falha na detecção');
  }
}

async function entregar(logger) {
  if (entregaEmCiclo) return;
  entregaEmCiclo = true;
  try {
    const resultado = await canalWorker.processarPendentes({ logger });
    if (resultado.enviadas || resultado.falhas || resultado.descartadas) {
      logger.info(resultado, 'notificações: entregas processadas');
    }
  } catch (erro) {
    logger.error({ erro }, 'notificações: falha ao processar a fila de entrega');
  } finally {
    entregaEmCiclo = false;
  }
}

/** Um ciclo completo sob demanda — usado por `POST /notificacoes/verificar`. */
export async function executarCicloCompleto({ logger = getLogger() } = {}) {
  const deteccao = await eventoService.verificarPendencias({ logger });
  const entrega = await canalWorker.processarPendentes({ logger });
  return { deteccao, entrega };
}

export default { iniciar, parar, executarCicloCompleto };
