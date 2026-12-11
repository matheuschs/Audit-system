import env from './config/env.js';
import logger from './config/logger.js';
import { verificarConexao, encerrarPool } from './config/database.js';
import { criarApp } from './app.js';
import erpPoller from './jobs/erpPoller.js';
import notificacaoPoller from './jobs/notificacaoPoller.js';

const app = criarApp();

try {
  await verificarConexao();
  logger.info(
    { host: env.DATABASE_HOST, banco: env.DATABASE_NAME },
    'conexão com o banco estabelecida',
  );
} catch (erro) {
  logger.fatal({ erro }, 'não foi possível conectar ao banco de dados');
  process.exit(1);
}

erpPoller.iniciar();
notificacaoPoller.iniciar();

const servidor = app.listen(env.PORT, () => {
  logger.info(
    { porta: env.PORT, ambiente: env.NODE_ENV },
    `StockLens API disponível em ${env.API_BASE_URL}`,
  );
});

/**
 * Encerramento gracioso: para de aceitar novas conexões, aguarda as em curso e
 * só então fecha o pool. Sem isso, um deploy pode interromper uma transação de
 * encerramento de auditoria pela metade.
 */
let encerrando = false;
async function encerrar(sinal) {
  if (encerrando) return;
  encerrando = true;
  logger.info({ sinal }, 'encerrando aplicação');
  erpPoller.parar();
  notificacaoPoller.parar();

  const prazo = setTimeout(() => {
    logger.error('encerramento excedeu 15s; forçando saída');
    process.exit(1);
  }, 15_000);
  prazo.unref();

  servidor.close(async () => {
    try {
      await encerrarPool();
      logger.info('encerrado com sucesso');
      process.exit(0);
    } catch (erro) {
      logger.error({ erro }, 'falha ao encerrar o pool');
      process.exit(1);
    }
  });
}

process.on('SIGTERM', () => encerrar('SIGTERM'));
process.on('SIGINT', () => encerrar('SIGINT'));
process.on('unhandledRejection', (motivo) => {
  logger.fatal({ motivo }, 'promise rejeitada sem tratamento');
  encerrar('unhandledRejection');
});
process.on('uncaughtException', (erro) => {
  logger.fatal({ erro }, 'exceção não capturada');
  encerrar('uncaughtException');
});
