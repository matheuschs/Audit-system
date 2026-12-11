import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { ConflitoError } from '../../errors/AppError.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import pausaRepo from '../../repositories/pausaPessoal.repository.js';
import contagemService from './contagemService.js';

/**
 * Pausa pessoal do auditor (migration 042; decisão do usuário, 29/10/2026).
 *
 * "Pausar" na tela de contagem pausa SÓ quem tocou: os colegas continuam
 * bipando. Pausar a auditoria inteira é do Gestor (`contagemService.pausar`,
 * que o perfil Auditor não tem mais).
 *
 * O tempo pausado é descontado do tempo do auditor em "Meu Desempenho". Para
 * isso a pausa também entra na trilha de auditoria NO MESMO FORMATO da pausa
 * geral (`auditoria_contagens`, status PAUSADA → ABERTA, autor = o auditor):
 * a jornada (`jornada.repository` / `calculo/jornada.js`) já transforma esse
 * par em intervalo de pausa do autor, sem nenhuma regra nova. A marca
 * `pessoal: true` distingue as duas na leitura da trilha.
 *
 * Não bloqueia leituras no servidor: quem pausou já está com a tela travada,
 * e a leitura feita ANTES de pausar e enviada depois (fila offline) precisa
 * ser aceita — recusá-la perderia contagem.
 */

async function registrarNaTrilha(client, { auditoriaId, contagem, autor, de, para }) {
  await auditLogRepo.registrar(
    {
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao: ACAO_LOG.ATUALIZAR,
      entidade: 'auditoria_contagens',
      entidadeId: contagem.id,
      auditoriaId,
      valoresAnteriores: { status: de },
      valoresNovos: { status: para, pessoal: true },
      ip: autor.ip,
      userAgent: autor.userAgent,
    },
    { client },
  );
}

/** Abre a pausa pessoal. Idempotente: pausar de novo devolve a que já existe. */
export async function pausar(auditoriaId, autor, principal) {
  const { contagem } = await contagemService.contextoContavel(auditoriaId, principal);

  if (contagem.status === 'PAUSADA') {
    throw new ConflitoError(
      'CONTAGEM_PAUSADA',
      'A contagem inteira já está pausada pelo gestor.',
    );
  }

  return withTransaction(async (client) => {
    const pausa = await pausaRepo.iniciar(auditoriaId, autor.id, { client });
    if (pausa.criada) {
      await registrarNaTrilha(client, { auditoriaId, contagem, autor, de: 'ABERTA', para: 'PAUSADA' });
    }
    return { ativa: true, iniciada_em: pausa.iniciada_em };
  });
}

/** Fecha a pausa pessoal. Idempotente: retomar sem estar pausado não é erro. */
export async function retomar(auditoriaId, autor, principal) {
  const { contagem } = await contagemService.contextoContavel(auditoriaId, principal);

  return withTransaction(async (client) => {
    const fechada = await pausaRepo.encerrar(auditoriaId, autor.id, { client });
    if (fechada) {
      await registrarNaTrilha(client, { auditoriaId, contagem, autor, de: 'PAUSADA', para: 'ABERTA' });
    }
    return { ativa: false };
  });
}

/** Estado para o painel da contagem: a pausa aberta do usuário, ou `null`. */
export async function doUsuario(auditoriaId, usuarioId) {
  const aberta = await pausaRepo.abertaDoUsuario(auditoriaId, usuarioId);
  return aberta ? { ativa: true, iniciada_em: aberta.iniciada_em } : null;
}

export default { pausar, retomar, doUsuario };
