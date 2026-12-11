import { ACAO_LOG, PERFIS } from '../../config/constants.js';
import { withTransaction } from '../../config/database.js';
import { ConflitoError, NaoEncontradoError, RegraNegocioError } from '../../errors/AppError.js';
import { marcas, regionais } from '../../repositories/cadastrosBasicos.repository.js';
import auditLogRepo from '../../repositories/auditLog.repository.js';
import { exigirUsuarioAtivo } from './usuarioVinculado.js';
import usuarioRepo from '../../repositories/usuario.repository.js';

/** Regionais e marcas. Mesma regra para as duas, parametrizada pela entidade. */

const ENTIDADES = {
  regionais: { repo: regionais, tabela: 'regionais', rotulo: 'Regional' },
  marcas: { repo: marcas, tabela: 'marcas', rotulo: 'Marca' },
};

function resolver(entidade) {
  const alvo = ENTIDADES[entidade];
  if (!alvo) throw new Error(`Entidade desconhecida: ${entidade}`);
  return alvo;
}

export async function listar(entidade, { apenasAtivos } = {}) {
  return resolver(entidade).repo.listar({ apenasAtivos });
}

export async function criar(entidade, dados, autor) {
  const { repo, tabela, rotulo } = resolver(entidade);

  const existente = await repo.buscarPorCodigo(dados.codigo);
  if (existente) {
    throw new ConflitoError('CODIGO_EM_USO', `${rotulo} com o código ${dados.codigo} já existe.`);
  }
  await validarGestor(dados);

  return withTransaction(async (client) => {
    const criado = await repo.criar({ ...dados, autorId: autor.id }, { client });
    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.CRIAR,
        entidade: tabela,
        entidadeId: criado.id,
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );
    return criado;
  });
}

export async function atualizar(entidade, id, dados, autor) {
  const { repo, tabela, rotulo } = resolver(entidade);

  const anterior = await repo.buscarPorId(id);
  if (!anterior) throw new NaoEncontradoError(rotulo);

  // Desativar algo que ainda classifica lojas quebraria os filtros e os
  // rankings por regional/marca sem aviso nenhum.
  if (dados.ativo === false && anterior.ativo) {
    const vinculadas = await repo.lojasVinculadas(id);
    if (vinculadas > 0) {
      throw new RegraNegocioError(
        'EM_USO_POR_LOJAS',
        `${rotulo} está vinculada a ${vinculadas} loja(s) ativa(s) e não pode ser desativada.`,
        { lojas_vinculadas: vinculadas },
      );
    }
  }

  await validarGestor(dados);

  if (dados.codigo && dados.codigo !== anterior.codigo) {
    const conflito = await repo.buscarPorCodigo(dados.codigo);
    if (conflito && String(conflito.id) !== String(id)) {
      throw new ConflitoError('CODIGO_EM_USO', `${rotulo} com este código já existe.`);
    }
  }

  return withTransaction(async (client) => {
    const atualizado = await repo.atualizar(id, { ...dados, autorId: autor.id }, { client });
    if (!atualizado) throw new NaoEncontradoError(rotulo);

    await auditLogRepo.registrar(
      {
        usuarioId: autor.id,
        usuarioNome: autor.nome,
        acao: ACAO_LOG.ATUALIZAR,
        entidade: tabela,
        entidadeId: id,
        valoresAnteriores: recorteAnterior(anterior, dados),
        valoresNovos: dados,
        ip: autor.ip,
        userAgent: autor.userAgent,
      },
      { client },
    );
    return atualizado;
  });
}

/**
 * Gestor da regional (só regionais usam o campo): usuário real, ativo e com o
 * perfil Gestor Regional — a tela só oferece esses, e o servidor garante o mesmo.
 */
async function validarGestor(dados) {
  if (dados.gestor_usuario_id) {
    await exigirUsuarioAtivo(dados.gestor_usuario_id, {
      codigo: 'GESTOR_INEXISTENTE_OU_INATIVO', rotulo: 'O gestor',
    });
    const vinculos = await usuarioRepo.listarVinculos(dados.gestor_usuario_id);
    if (!vinculos.some((v) => v.perfil === PERFIS.GESTOR_REGIONAL)) {
      throw new RegraNegocioError(
        'GESTOR_SEM_PERFIL_GESTOR_REGIONAL',
        'O gestor da regional precisa ter o perfil Gestor Regional.',
      );
    }
  }
}

/** O que existia antes, só nos campos que a edição tocou (mais os básicos). */
function recorteAnterior(anterior, dados) {
  const saida = { codigo: anterior.codigo, nome: anterior.nome, ativo: anterior.ativo };
  for (const campo of ['email', 'uf', 'gestor_usuario_id']) {
    if (campo in dados && campo in anterior) saida[campo] = anterior[campo];
  }
  return saida;
}

export default { listar, criar, atualizar };
