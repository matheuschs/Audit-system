import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import storage from '../../config/storage.js';
import { ConflitoError, RegraNegocioError } from '../../errors/AppError.js';
import historicoRepo from '../../repositories/historicoAuditorias.repository.js';
import painelRepo from '../../repositories/painelIndicadores.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import cacheService from '../cache/cacheService.js';
import { getLogger } from '../../config/logger.js';

/**
 * Apagar todo o histórico de auditorias (RN-68). Só o Administrador (a rota exige).
 *
 * Apaga TODAS as auditorias, em qualquer status, com leituras, saldos, resultados, indicadores,
 * equipes e notificações delas. A trilha do sistema (`audit_logs`) fica: ela é imutável e ganha o
 * registro desta exclusão, com o que foi apagado. A confirmação é o TOTAL de auditorias digitado:
 * o servidor o confere, não só a tela.
 *
 * É DEMORADO (milhões de linhas de snapshot e contagem, em cascata), então roda em segundo plano:
 * o pedido volta na hora e a tela acompanha pelo resumo (`apagando`). Uma transação só, sem limite
 * de tempo de comando: ou apaga tudo, ou não apaga nada. Enquanto roda, o sistema pode ficar lento
 * e quem mexer em auditoria espera. O estado fica na memória desta instância do servidor.
 */

const num = (v) => Number(v ?? 0);

const estado = { apagando: false, iniciadaEm: null, erro: null, resultado: null };

export async function resumo() {
  const r = await historicoRepo.resumo();
  return {
    auditorias: num(r.auditorias),
    finalizadas: num(r.finalizadas),
    canceladas: num(r.canceladas),
    em_andamento: num(r.em_andamento),
    leituras: num(r.leituras),
    saldos_importados: num(r.saldos_importados),
    apagando: estado.apagando,
    iniciada_em: estado.iniciadaEm,
    erro: estado.erro,
    resultado: estado.resultado,
  };
}

/** Confere a confirmação e dispara a exclusão em segundo plano. Volta antes de ela terminar. */
export async function apagarTudo({ confirmarTotal }, autor) {
  if (estado.apagando) {
    throw new ConflitoError('APAGANDO_HISTORICO', 'Já há uma exclusão do histórico em andamento.');
  }

  const atual = await historicoRepo.resumo();
  const total = num(atual.auditorias);
  if (total === 0) throw new RegraNegocioError('SEM_AUDITORIAS', 'Não há auditorias para apagar.');
  if (Number(confirmarTotal) !== total) {
    throw new RegraNegocioError(
      'CONFIRMACAO_DIVERGENTE',
      `O total digitado não confere: hoje há ${total} auditoria(s). Confira e tente de novo.`,
      { total },
    );
  }

  Object.assign(estado, { apagando: true, iniciadaEm: new Date().toISOString(), erro: null, resultado: null });
  executar(autor).catch(() => {}); // o erro já foi guardado em `estado`
  return { iniciada: true, auditorias: total };
}

async function executar(autor) {
  const log = getLogger();
  try {
    const { apagadas, antes, caminhos } = await withTransaction(async (client) => {
      // Operação rara e pesada: sem o limite de tempo de comando que protege as consultas comuns.
      await client.query('SET LOCAL statement_timeout = 0');

      const antesDeApagar = await historicoRepo.resumo({ client });
      const arquivos = await historicoRepo.arquivos({ client });

      // A trilha é gravada ANTES da exclusão e na mesma transação: se o DELETE falhar, nada fica.
      await auditLogRepo.registrar(
        {
          usuarioId: autor.id,
          usuarioNome: autor.nome,
          acao: ACAO_LOG.EXCLUIR,
          entidade: 'auditorias',
          entidadeId: null,
          valoresAnteriores: {
            auditorias: num(antesDeApagar.auditorias),
            finalizadas: num(antesDeApagar.finalizadas),
            canceladas: num(antesDeApagar.canceladas),
            em_andamento: num(antesDeApagar.em_andamento),
            leituras: num(antesDeApagar.leituras),
            saldos_importados: num(antesDeApagar.saldos_importados),
          },
          contexto: { operacao: 'APAGAR_TODO_O_HISTORICO' },
          ip: autor.ip,
          userAgent: autor.userAgent,
        },
        { client },
      );

      const quantidade = await historicoRepo.apagarTodas({ client });
      return { apagadas: quantidade, antes: antesDeApagar, caminhos: arquivos };
    });

    // Depois do COMMIT: o que não impede a exclusão de valer. Arquivo que não sai fica órfão no
    // storage, e a view dos indicadores se refaz na próxima atualização.
    await Promise.allSettled(caminhos.map((c) => storage.remover(c)));
    await painelRepo.atualizarDivergenciasConfirmadas()
      .catch((erro) => log.warn({ erro }, 'não atualizou a view de divergências'));
    await cacheService.invalidarDerivadosDeAuditoria();

    estado.resultado = {
      auditorias_apagadas: apagadas,
      leituras_apagadas: num(antes.leituras),
      arquivos_removidos: caminhos.length,
    };
    log.info(estado.resultado, 'histórico de auditorias apagado');
  } catch (erro) {
    estado.erro = erro.message ?? 'Erro ao apagar o histórico.';
    log.error({ erro }, 'falha ao apagar o histórico de auditorias');
    throw erro;
  } finally {
    estado.apagando = false;
  }
}

export default { resumo, apagarTudo };
