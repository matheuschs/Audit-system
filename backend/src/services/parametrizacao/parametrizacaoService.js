import { ACAO_LOG } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { ConflitoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import parametrizacaoRepo from '../../repositories/parametrizacao.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';

/**
 * Faixas de criticidade e motivos de divergência.
 *
 * A não-sobreposição das faixas é garantida pelo banco (constraint EXCLUDE).
 * Aqui traduzimos a violação para uma mensagem que diz o que fazer, em vez de
 * devolver o texto cru do PostgreSQL.
 */

export async function listarCriticidades(filtros) {
  return parametrizacaoRepo.listarCriticidades(filtros);
}

export async function criarCriticidade(dados, autor) {
  return executarComTratativaDeFaixa(async () =>
    withTransaction(async (client) => {
      const faixa = await parametrizacaoRepo.criarCriticidade(
        { ...dados, autor_id: autor.id },
        { client },
      );
      await registrarLog(client, autor, ACAO_LOG.CRIAR, 'criticidade_faixas', faixa.id, null, dados);
      return faixa;
    }),
  );
}

export async function atualizarCriticidade(id, dados, autor) {
  const anterior = await parametrizacaoRepo.buscarCriticidadePorId(id);
  if (!anterior) throw new NaoEncontradoError('Faixa de criticidade');

  return executarComTratativaDeFaixa(async () =>
    withTransaction(async (client) => {
      const faixa = await parametrizacaoRepo.atualizarCriticidade(
        id,
        { ...dados, autor_id: autor.id },
        { client },
      );
      if (!faixa) throw new NaoEncontradoError('Faixa de criticidade');

      await registrarLog(
        client, autor, ACAO_LOG.ATUALIZAR, 'criticidade_faixas', id,
        { valor_min: anterior.valor_min, valor_max: anterior.valor_max, nome: anterior.nome },
        dados,
      );
      return faixa;
    }),
  );
}

export async function listarMotivos(filtros) {
  return parametrizacaoRepo.listarMotivos(filtros);
}

/** Motivos de devolução/reprovação de etapa (T32) — domínio à parte de motivos de divergência. */
export async function listarMotivosDevolucao(filtros) {
  return parametrizacaoRepo.listarMotivosDevolucao(filtros);
}

export async function criarMotivo(dados, autor) {
  return withTransaction(async (client) => {
    try {
      const motivo = await parametrizacaoRepo.criarMotivo({ ...dados, autor_id: autor.id }, { client });
      await registrarLog(client, autor, ACAO_LOG.CRIAR, 'motivos_divergencia', motivo.id, null, dados);
      return motivo;
    } catch (erro) {
      if (erro.code === '23505') {
        throw new ConflitoError('MOTIVO_EM_USO', 'Já existe um motivo com este código.');
      }
      throw erro;
    }
  });
}

export async function atualizarMotivo(id, dados, autor) {
  const anterior = await parametrizacaoRepo.buscarMotivoPorId(id);
  if (!anterior) throw new NaoEncontradoError('Motivo de divergência');

  return withTransaction(async (client) => {
    const motivo = await parametrizacaoRepo.atualizarMotivo(
      id, { ...dados, autor_id: autor.id }, { client },
    );
    if (!motivo) throw new NaoEncontradoError('Motivo de divergência');

    await registrarLog(
      client, autor, ACAO_LOG.ATUALIZAR, 'motivos_divergencia', id,
      { nome: anterior.nome, ativo: anterior.ativo }, dados,
    );
    return motivo;
  });
}

/**
 * Classifica um valor financeiro na faixa correspondente.
 *
 * Recebe as faixas já resolvidas — durante o cálculo de uma auditoria elas
 * vêm do conjunto congelado, nunca do banco (RN-22).
 */
export function classificarValor(valorAbsoluto, faixas) {
  const valor = Math.abs(Number(valorAbsoluto));
  return (
    faixas.find((f) => {
      const min = Number(f.valor_min ?? 0);
      const max = f.valor_max === null || f.valor_max === undefined ? Infinity : Number(f.valor_max);
      return valor >= min && valor < max;
    }) ?? null
  );
}

// ---------------------------------------------------------------------------

async function executarComTratativaDeFaixa(operacao) {
  try {
    return await operacao();
  } catch (erro) {
    if (erro.code === '23P01') {
      throw new RegraNegocioError(
        'FAIXA_SOBREPOSTA',
        'A faixa informada se sobrepõe a outra já cadastrada no mesmo escopo. ' +
          'Ajuste os limites para que as faixas fiquem contíguas, sem sobreposição.',
      );
    }
    if (erro.code === '23505') {
      throw new ConflitoError(
        'CRITICIDADE_EM_USO',
        'Já existe uma faixa com este código neste escopo.',
      );
    }
    throw erro;
  }
}

function registrarLog(client, autor, acao, entidade, entidadeId, anteriores, novos) {
  return auditLogRepo.registrar(
    {
      usuarioId: autor.id,
      usuarioNome: autor.nome,
      acao,
      entidade,
      entidadeId,
      valoresAnteriores: anteriores,
      valoresNovos: novos,
      ip: autor.ip,
      userAgent: autor.userAgent,
    },
    { client },
  );
}

export default {
  listarCriticidades,
  criarCriticidade,
  atualizarCriticidade,
  listarMotivos,
  criarMotivo,
  atualizarMotivo,
  listarMotivosDevolucao,
  classificarValor,
};
