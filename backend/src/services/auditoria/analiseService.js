import { withTransaction } from '../../config/database.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import justificativaRepo from '../../repositories/justificativa.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import auditoriaService from './auditoriaService.js';
import statusMachine, { STATUS } from './statusMachine.js';

/**
 * A ponte entre "a apuração existe" e "está pronta para aprovação".
 *
 * Duas transições, uma decisão em comum: quantos itens ainda precisam de
 * justificativa aprovada. Zero pendências pula direto para
 * AGUARDANDO_APROVACAO — "automático" na tabela da máquina de estados
 * (docs/03-fluxo-de-status.md), porque não há nada para o gestor decidir
 * quando não sobrou pendência nenhuma.
 */

export async function solicitarJustificativa(auditoriaId, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  if (auditoria.status !== STATUS.EM_ANALISE) {
    throw new RegraNegocioError(
      'STATUS_NAO_PERMITE',
      `Auditoria em ${auditoria.status} não está em análise.`,
      { status: auditoria.status },
    );
  }

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    const pendentes = await justificativaRepo.contarPendentes(auditoriaId, { client });
    const destino = pendentes > 0 ? STATUS.AGUARDANDO_JUSTIFICATIVA : STATUS.AGUARDANDO_APROVACAO;

    await statusMachine.transicionar(client, {
      auditoria: travada,
      statusNovo: destino,
      autor,
      metadados: { itens_pendentes: pendentes },
      // Achado real: o template de AUDITORIA_JUSTIFICATIVA_SOLICITADA lê
      // `ctx.pendencias?.itens`, mas só `metadados` (histórico) recebia esse
      // número — o aviso sempre mostrava "0 item(ns)". `contextoNotificacao`
      // é o que de fato chega ao template (ver statusMachine.notificar).
      contextoNotificacao: { pendencias: { itens: pendentes } },
    });

    return auditoriaRepo.buscarPorId(auditoriaId, { client });
  });
}

/**
 * Confirma que as justificativas exigidas estão todas aprovadas e avança
 * para a etapa de aprovação. Funciona a partir de EM_ANALISE (quando o
 * gestor confirma sem ter passado pela solicitação explícita) ou de
 * AGUARDANDO_JUSTIFICATIVA (o caminho normal).
 *
 * `justificativa` é opcional (T30): um texto livre de contexto sobre o
 * encerramento, diferente do `motivo` que `statusMachine.transicionar` exige
 * em transições sensíveis — aqui não há exigência de tamanho, porque a
 * cadeia de aprovação ainda pode devolver ou reprovar, então não é uma
 * decisão irreversível como cancelar. Gravada tanto na coluna
 * `auditorias.justificativa_encerramento` (fica visível a qualquer momento,
 * inclusive depois de reaberturas) quanto em `metadados` do histórico de
 * status (fica no ponto exato da trilha em que foi escrita).
 */
export async function encaminharParaAprovacao(auditoriaId, { justificativa } = {}, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  const origem = [STATUS.EM_ANALISE, STATUS.AGUARDANDO_JUSTIFICATIVA];
  if (!origem.includes(auditoria.status)) {
    throw new RegraNegocioError(
      'STATUS_NAO_PERMITE',
      `Auditoria em ${auditoria.status} não pode avançar para aprovação agora.`,
      { status: auditoria.status },
    );
  }

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    const pendentes = await justificativaRepo.itensPendentes(auditoriaId, { client });
    if (pendentes.length) {
      throw new RegraNegocioError(
        'JUSTIFICATIVAS_PENDENTES',
        `${pendentes.length} item(ns) ainda exigem justificativa aprovada.`,
        { total: pendentes.length },
      );
    }

    // Mesmo achado de `encerramentoService.executar`: AUDITORIA_APROVACAO_SOLICITADA
    // lê `ctx.apuracao.valor_divergencia` e nada preenchia — sempre R$ 0,00.
    const apuracaoNotificacao = await resultadoRepo.resumoParaNotificacao(auditoriaId, { client });

    await statusMachine.transicionar(client, {
      auditoria: travada,
      statusNovo: STATUS.AGUARDANDO_APROVACAO,
      autor,
      metadados: justificativa ? { justificativa_encerramento: justificativa } : undefined,
      camposExtras: justificativa ? { justificativa_encerramento: justificativa } : {},
      contextoNotificacao: { apuracao: apuracaoNotificacao },
    });

    return auditoriaRepo.buscarPorId(auditoriaId, { client });
  });
}

export default { solicitarJustificativa, encaminharParaAprovacao };
