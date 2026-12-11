import { ACAO_LOG } from '../../config/constants.js';
import { NaoAutorizadoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import feedbackRepo from '../../repositories/feedback.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';

/**
 * Feedback do gestor sobre o desempenho de um auditor (Fase 9, seção 26).
 *
 * Quem registra é `desempenho.feedback_registrar` — checado na rota. Este
 * service garante duas coisas de negócio que a rota não sabe checar sozinha:
 * o alvo é um usuário de verdade, e ninguém dá feedback a si mesmo (o CHECK
 * `feedback_autor_diferente` do banco garante isso na última instância, mas
 * um erro de negócio com mensagem clara é melhor que estourar a constraint).
 */

const TIPOS = Object.freeze(['QUALIDADE', 'PRODUTIVIDADE', 'PRAZO', 'RECONHECIMENTO', 'GERAL']);

export async function registrar(dados, autor) {
  if (Number(dados.auditor_id) === Number(autor.id)) {
    throw new RegraNegocioError('FEEDBACK_AUTOR_INVALIDO', 'Não é possível registrar feedback para si mesmo.');
  }
  if (!TIPOS.includes(dados.tipo)) {
    throw new RegraNegocioError('TIPO_INVALIDO', `Tipo de feedback desconhecido: ${dados.tipo}.`);
  }

  const auditor = await usuarioRepo.buscarPorId(dados.auditor_id);
  if (!auditor || !auditor.ativo) throw new NaoEncontradoError('Usuário');

  const feedback = await feedbackRepo.registrar({
    auditor_id: dados.auditor_id,
    gestor_id: autor.id,
    auditoria_id: dados.auditoria_id ?? null,
    tipo: dados.tipo,
    conteudo: dados.conteudo,
  });

  await auditLogRepo.registrar({
    usuarioId: autor.id,
    usuarioNome: autor.nome,
    acao: ACAO_LOG.CRIAR,
    entidade: 'auditor_feedbacks',
    entidadeId: feedback.id,
    auditoriaId: dados.auditoria_id ?? null,
    valoresNovos: { auditor_id: dados.auditor_id, tipo: dados.tipo },
    ip: autor.ip,
    userAgent: autor.userAgent,
  });

  return feedback;
}

/** Os feedbacks do PRÓPRIO usuário — nunca de terceiro (mesma regra da seção 33). */
export async function meusFeedbacks(usuarioId) {
  const feedbacks = await feedbackRepo.listarDoAuditor(usuarioId);
  // Marcar como lido é efeito colateral da própria leitura — não existe uma
  // ação de "marcar como lido" separada no produto, e adiar isso para uma
  // segunda chamada só criaria uma tela que nunca confirma a leitura.
  await Promise.all(
    feedbacks.filter((f) => !f.lido_em).map((f) => feedbackRepo.marcarLido(f.id)),
  );
  return feedbacks;
}

/** Só o autor pode remover o próprio feedback (o auditor nunca pode apagar o que recebeu). */
export async function excluir(id, autor) {
  const feedback = await feedbackRepo.buscarPorId(id);
  if (!feedback) throw new NaoEncontradoError('Feedback');
  if (Number(feedback.gestor_id) !== Number(autor.id)) {
    throw new NaoAutorizadoError('Só quem registrou o feedback pode removê-lo.');
  }
  await feedbackRepo.excluir(id, { autorId: autor.id });
}

export default { registrar, meusFeedbacks, excluir };
