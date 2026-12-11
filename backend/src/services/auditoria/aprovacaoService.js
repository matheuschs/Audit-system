import { ACAO_LOG } from '../../config/constants.js';
import { CHAVES } from '../../config/parametros.js';
import { withTransaction } from '../../config/database.js';
import { getLogger } from '../../config/logger.js';
import { ConflitoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import aprovacaoRepo from '../../repositories/aprovacao.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import painelRepo from '../../repositories/painelIndicadores.repository.js';
import parametrizacaoRepo from '../../repositories/parametrizacao.repository.js';
import cacheService from '../cache/cacheService.js';
import auditoriaService from './auditoriaService.js';
import encerramentoService from './encerramentoService.js';
import statusMachine, { STATUS } from './statusMachine.js';
import eventoService from '../notificacao/eventoService.js';
import { contextoDaAuditoria } from '../notificacao/contextoAuditoria.js';

/**
 * Etapas de aprovação (RN-30 #6) e o gatilho do encerramento.
 *
 * A cadeia de etapas vem congelada na auditoria (`aprovacao.etapas`, ex.:
 * `['GESTOR']` ou `['GESTOR','DIRETORIA']`) e é decidida em ordem: a etapa 2
 * não pode ser aprovada antes da 1. Aprovar a última etapa é o próprio
 * gatilho do encerramento (RN-31) — dentro da mesma transação, não um
 * segundo passo que alguém precisa lembrar de clicar.
 */

export async function listar(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  const decisoes = await aprovacaoRepo.listar(auditoriaId);
  const etapasConfiguradas = auditoria.parametros_congelados?.parametros?.[CHAVES.APROVACAO_ETAPAS] ?? [];
  const aprovadas = new Set(decisoes.filter((d) => d.decisao === 'APROVADA').map((d) => d.etapa));

  return {
    etapas_configuradas: etapasConfiguradas,
    proxima_etapa: etapasConfiguradas.find((e) => !aprovadas.has(e)) ?? null,
    decisoes,
  };
}

/**
 * Decide uma etapa.
 *
 * Aprovar avança a cadeia — e finaliza a auditoria, se for a última etapa.
 * Reprovar ou devolver **reinicia a cadeia inteira**: uma aprovação anterior
 * atestava um resultado que está prestes a mudar (nova justificativa, novo
 * recálculo), e mantê-la valendo seria pior do que pedir de novo. O que
 * aconteceu não se perde — fica em `audit_logs`, para sempre; é só a tabela
 * de decisões *correntes* que volta a zero.
 */
export async function decidir(auditoriaId, { etapa, decisao, observacao, motivo_id: motivoId }, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  const resultado = await withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    if (travada.status !== STATUS.AGUARDANDO_APROVACAO) {
      throw new RegraNegocioError(
        'STATUS_NAO_PERMITE_APROVACAO',
        `Auditoria em ${travada.status} não admite decisão de aprovação agora.`,
        { status: travada.status },
      );
    }

    const congelados = travada.parametros_congelados?.parametros ?? {};
    const etapasConfiguradas = congelados[CHAVES.APROVACAO_ETAPAS] ?? ['GESTOR'];
    const exigeParecer = congelados[CHAVES.APROVACAO_PARECER_REPROVACAO] !== false;

    const decisoes = await aprovacaoRepo.listar(auditoriaId, { client });
    const aprovadas = new Set(decisoes.filter((d) => d.decisao === 'APROVADA').map((d) => d.etapa));
    const indice = etapasConfiguradas.findIndex((e) => !aprovadas.has(e));

    if (indice === -1) {
      throw new RegraNegocioError(
        'SEM_ETAPA_PENDENTE',
        'Todas as etapas de aprovação configuradas já foram concluídas.',
      );
    }

    const etapaEsperada = etapasConfiguradas[indice];
    if (etapa !== etapaEsperada) {
      throw new ConflitoError(
        'ETAPA_INCORRETA',
        `A etapa pendente é ${etapaEsperada}, não ${etapa}. A tela pode estar desatualizada.`,
        { etapa_pendente: etapaEsperada },
      );
    }

    if (decisao !== 'APROVADA') {
      if (exigeParecer && !(observacao ?? '').trim()) {
        throw new RegraNegocioError(
          'PARECER_OBRIGATORIO',
          'Descreva o motivo antes de reprovar ou devolver.',
        );
      }

      // Motivo (T32) — domínio de `motivos_devolucao`, não de
      // `motivos_divergencia`. Sem coluna própria: devolver/reprovar nunca
      // insere linha em `auditoria_aprovacoes` (só `APROVADA` faz isso, no
      // ramo abaixo), então o motivo é gravado onde a decisão de fato
      // acontece — `auditoria_status_historico.metadados`, junto do
      // `statusMachine.transicionar` que já muda o status nesta mesma
      // transação.
      if (!motivoId) {
        throw new RegraNegocioError(
          'MOTIVO_OBRIGATORIO',
          'Selecione um motivo antes de reprovar ou devolver.',
        );
      }
      const motivo = await parametrizacaoRepo.buscarMotivoDevolucaoPorId(motivoId, { client });
      if (!motivo || !motivo.ativo) {
        throw new NaoEncontradoError('Motivo de devolução ativo');
      }
      if (motivo.aplicavel_a !== 'AMBOS' && motivo.aplicavel_a !== decisao) {
        throw new RegraNegocioError(
          'MOTIVO_NAO_APLICAVEL',
          `O motivo "${motivo.nome}" não se aplica a esta decisão.`,
        );
      }

      await aprovacaoRepo.reiniciar(auditoriaId, { client });

      // Devolução pede mais justificativa; reprovação manda voltar para a
      // análise inteira. Os dois destinos já existem na máquina de estados,
      // com a mesma permissão e a mesma exigência de motivo.
      const destino = decisao === 'DEVOLVIDA' ? STATUS.AGUARDANDO_JUSTIFICATIVA : STATUS.EM_ANALISE;

      await statusMachine.transicionar(client, {
        auditoria: travada,
        statusNovo: destino,
        autor,
        motivo: observacao,
        metadados: { etapa, decisao, motivo_id: String(motivo.id), motivo_codigo: motivo.codigo, motivo_nome: motivo.nome },
      });

      await auditLogRepo.registrar(
        {
          usuarioId: autor.id,
          usuarioNome: autor.nome,
          acao: ACAO_LOG.ATUALIZAR,
          entidade: 'auditoria_aprovacoes',
          entidadeId: auditoriaId,
          auditoriaId,
          valoresNovos: { etapa, decisao, observacao, motivo: motivo.codigo },
          ip: autor.ip,
          userAgent: autor.userAgent,
        },
        { client },
      );

      return {
        decisao: null,
        finalizada: false,
        auditoria: await auditoriaRepo.buscarPorId(auditoriaId, { client }),
      };
    }

    const registrada = await aprovacaoRepo.registrar(
      {
        auditoria_id: auditoriaId,
        etapa,
        ordem: indice + 1,
        autor_id: autor.id,
        decisao: 'APROVADA',
        observacao,
        ip: autor.ip,
      },
      { client },
    );

    const ultimaEtapa = indice === etapasConfiguradas.length - 1;
    if (ultimaEtapa) {
      await encerramentoService.executar(client, { auditoriaId, autor });
    } else {
      // Etapa intermediária aprovada (ex.: GESTOR aprovou numa cadeia
      // ['GESTOR','DIRETORIA']) — a última etapa emite AUDITORIA_FINALIZADA
      // por dentro de encerramentoService (via statusMachine), então este
      // evento cobre só as etapas do meio, que não mudam o status da
      // auditoria e por isso não passam pela máquina de estados.
      const contextoNotificacao = await contextoDaAuditoria(
        travada,
        { autor: { id: autor.id, nome: autor.nome }, etapa },
        { client },
      );
      await eventoService.emitir(client, {
        tipoCodigo: 'AUDITORIA_ETAPA_APROVADA',
        contexto: contextoNotificacao,
        ocorrencia: `aprovacao${registrada.id}`,
      });
    }

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.APROVAR,
        entidade: 'auditoria_aprovacoes',
        entidadeId: registrada.id,
        auditoriaId,
        valoresNovos: { etapa, decisao: 'APROVADA', ultima_etapa: ultimaEtapa },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return {
      decisao: registrada,
      finalizada: ultimaEtapa,
      auditoria: await auditoriaRepo.buscarPorId(auditoriaId, { client }),
    };
  });

  // Fora da transação, de propósito: um refresh de view não deve segurar o
  // COMMIT do encerramento, e uma falha aqui não deve desfazê-lo — o pior
  // cenário é a view ficar momentaneamente desatualizada até o próximo
  // encerramento ou até alguém chamar o refresh manual.
  if (resultado.finalizada) {
    try {
      await painelRepo.atualizarDivergenciasConfirmadas();
    } catch (erro) {
      getLogger().warn({ erro, auditoriaId }, 'falha ao atualizar mv_divergencias_confirmadas');
    } finally {
      // Depois do refresh (ou da falha dele): a invalidação do COMMIT pode ter sido recachada com a
      // view velha.
      await cacheService.invalidarDerivadosDeAuditoria();
    }
  }

  return resultado;
}

export default { listar, decidir };
