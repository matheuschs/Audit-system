import { pool, withTransaction } from '../../backend/src/config/database.js';
import logger from '../../backend/src/config/logger.js';

import * as perfisPermissoes from './01_perfis_permissoes.js';
import * as usuarioAdmin from './02_usuario_admin.js';
import * as parametros from './03_parametros.js';
import * as criticidadesMotivos from './04_criticidades_motivos.js';
import * as notificacaoTipos from './05_notificacao_tipos.js';
import * as notificacaoRegras from './06_notificacao_regras.js';

/**
 * Executor de seeds.
 *
 * Todos os seeds são idempotentes e rodam dentro de UMA transação: ou o
 * ambiente fica inteiro consistente, ou nada é aplicado. Um seed parcial
 * deixaria perfis sem permissões, e o sistema subiria com controle de acesso
 * silenciosamente incompleto.
 */

const SEEDS = [
  perfisPermissoes, usuarioAdmin, parametros, criticidadesMotivos, notificacaoTipos,
  notificacaoRegras,
];

async function main() {
  logger.info('executando seeds...');

  await withTransaction(async (client) => {
    for (const seed of SEEDS) {
      const log = (mensagem) => logger.info(`  · ${mensagem}`);
      logger.info(`→ ${seed.nome}`);
      await seed.executar(client, log);
    }
  });

  logger.info('seeds aplicados com sucesso');
}

try {
  await main();
  await pool.end();
  process.exit(0);
} catch (erro) {
  logger.fatal({ erro }, 'falha ao executar seeds');
  await pool.end().catch(() => {});
  process.exit(1);
}
