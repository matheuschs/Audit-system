import { withTransaction } from '../../config/database.js';
import { ACAO_LOG } from '../../config/constants.js';
import { NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import metaRepo from '../../repositories/meta.repository.js';
import usuarioRepo from '../../repositories/usuario.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import { METRICAS_META, PERIODO_META, progressoMeta, valorRealDaMetrica } from '../calculo/metas.js';

/**
 * Metas de desempenho do auditor (Fase 9, seção 24).
 *
 * Quem define é `desempenho.meta_gerenciar` (GESTOR_AUDITORIA/ADMIN) — o
 * próprio auditor só lê, nunca define a própria meta. A checagem da
 * permissão fica no middleware `authorize` da rota; este service assume que
 * quem chamou `definir` já passou por ela e só valida o que é de negócio:
 * o alvo existe e a métrica/período são reconhecidos.
 */

async function garantirUsuarioValido(usuarioId) {
  const usuario = await usuarioRepo.buscarPorId(usuarioId);
  if (!usuario || !usuario.ativo) throw new NaoEncontradoError('Usuário');
  return usuario;
}

/**
 * Define (ou substitui) a meta corrente de um usuário para uma métrica.
 *
 * `vigencia_inicio` padrão é hoje — não faz sentido a gestão retroagir uma
 * meta para um mês que já passou sem dizer explicitamente a partir de
 * quando ela vale.
 */
export async function definir(dados, autor) {
  await garantirUsuarioValido(dados.usuario_id);

  if (!METRICAS_META.includes(dados.metrica)) {
    throw new RegraNegocioError('METRICA_INVALIDA', `Métrica desconhecida: ${dados.metrica}.`);
  }
  if (!Object.values(PERIODO_META).includes(dados.periodo ?? 'MENSAL')) {
    throw new RegraNegocioError('PERIODO_INVALIDO', `Período desconhecido: ${dados.periodo}.`);
  }

  return withTransaction(async (client) => {
    const meta = await metaRepo.definir(
      {
        usuario_id: dados.usuario_id,
        metrica: dados.metrica,
        alvo: dados.alvo,
        periodo: dados.periodo ?? 'MENSAL',
        vigencia_inicio: dados.vigencia_inicio ?? new Date().toISOString().slice(0, 10),
        observacao: dados.observacao,
      },
      autor.id,
      { client },
    );

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: 'auditor_metas',
        entidadeId: meta.id,
        valoresNovos: { usuario_id: dados.usuario_id, metrica: dados.metrica, alvo: dados.alvo },
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );

    return meta;
  });
}

/**
 * As metas correntes de um usuário, já com o progresso contra `resumo`.
 *
 * `resumo` é o MESMO objeto que `desempenhoService.meuResumo` calculou para
 * a tela — nunca uma segunda leitura paralela que poderia divergir do
 * número já mostrado acima na mesma página.
 */
export async function comProgresso(usuarioId, resumo) {
  const metas = await metaRepo.correntesDoUsuario(usuarioId);
  return metas.map((meta) => progressoMeta(meta, valorRealDaMetrica(meta.metrica, resumo)));
}

export default { definir, comProgresso };
