import { withTransaction } from '../../config/database.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import auditoriaRepo from '../../repositories/auditoria.repository.js';
import aprovacaoRepo from '../../repositories/aprovacao.repository.js';
import indicadorRepo from '../../repositories/indicador.repository.js';
import reaberturaRepo from '../../repositories/reabertura.repository.js';
import resultadoRepo from '../../repositories/resultado.repository.js';
import auditoriaService from './auditoriaService.js';
import statusMachine, { STATUS } from './statusMachine.js';

/**
 * Reabertura de auditoria finalizada (RN-33).
 *
 * A permissão (`auditoria.reabrir`) já é o primeiro filtro — e um filtro
 * severo de propósito: nem o Gestor de Auditoria a tem por padrão (ver
 * `config/constants.js`). Reabrir desfaz uma prova; é decisão de quem
 * administra o sistema, não de rotina operacional.
 */

export async function listar(auditoriaId, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);
  return reaberturaRepo.listar(auditoriaId);
}

export async function reabrir(auditoriaId, motivo, autor, principal) {
  const auditoria = await auditoriaRepo.buscarPorId(auditoriaId);
  if (!auditoria) throw new NaoEncontradoError('Auditoria');
  await auditoriaService.garantirAcesso(auditoria, principal);

  return withTransaction(async (client) => {
    const travada = await auditoriaRepo.travarParaAtualizacao(auditoriaId, client);
    if (!travada) throw new NaoEncontradoError('Auditoria');

    if (travada.status !== STATUS.FINALIZADA) {
      throw new RegraNegocioError(
        'AUDITORIA_NAO_FINALIZADA',
        'Só é possível reabrir uma auditoria finalizada.',
        { status: travada.status },
      );
    }

    // Cópia integral, ANTES de qualquer coisa mudar: é a prova do que a
    // auditoria dizia no instante em que alguém decidiu mexer nela de novo.
    const itens = await resultadoRepo.listarCompleto(auditoriaId, { client });
    const indicadores = await indicadorRepo.buscar(auditoriaId, { client });

    await reaberturaRepo.registrar(
      {
        auditoria_id: auditoriaId,
        motivo,
        autor_id: autor.id,
        status_anterior: travada.status,
        resultado_congelado: { itens, indicadores },
        ip: autor.ip,
      },
      { client },
    );

    // A cadeia de aprovação valia para o resultado congelado que acabou de
    // ser fotografado. Depois de reaberta, cada etapa precisa decidir de
    // novo sobre o que a auditoria disser desta vez.
    await aprovacaoRepo.reiniciar(auditoriaId, { client });

    // exigeMotivo=true na transição FINALIZADA→EM_ANALISE já garante os
    // ≥20 caracteres (RN-33) — a mesma regra usada em toda a máquina de
    // estados, não uma checagem própria deste service.
    await statusMachine.transicionar(client, {
      auditoria: travada,
      statusNovo: STATUS.EM_ANALISE,
      autor,
      motivo,
    });

    return auditoriaRepo.buscarPorId(auditoriaId, { client });
  });
}

export default { listar, reabrir };
