import { NaoAutenticadoError } from '../../errors/AppError.js';
import { createHash } from 'node:crypto';

import usuarioRepo from '../../repositories/usuario.repository.js';
import sessaoCache from './sessaoCache.js';

/**
 * Revalidação do access token.
 *
 * O JWT carrega permissões e escopos para a autorização não consultar o banco, mas isso deixava o
 * token valendo por 15 min depois de desativar/excluir o usuário, mexer nos vínculos ou encerrar a
 * sessão. Aqui o `authenticate` confere, a cada requisição, um estado guardado em memória com TTL
 * curto (`SESSAO_REVALIDACAO_TTL_SEGUNDOS`, padrão 15 s; ver `sessaoCache.js`):
 *
 *  - usuário existe, está ativo e não foi excluído;
 *  - a sessão (família do refresh token, claim `fam`) ainda tem refresh token não revogado —
 *    logout, logout-all, troca/reset de senha, desativação e reuso detectado a encerram;
 *  - perfis, escopos e permissões atuais são os mesmos que o token carrega. Se mudaram, o token é
 *    recusado com 401 e o cliente renova a sessão, recebendo o novo conjunto.
 *
 * A escrita que muda qualquer dessas coisas chama `invalidarUsuario` (repositórios de usuário e de
 * refresh token, depois do COMMIT): neste processo a mudança vale na requisição seguinte.
 * O cache é POR PROCESSO. Com mais de um processo, os outros só enxergam a mudança quando a entrada
 * expira: a janela máxima é o TTL, não os 15 min do JWT.
 *
 * Tokens emitidos antes desta versão não têm `fam`: a checagem de sessão é pulada para eles (valem
 * no máximo até expirarem); as demais checagens se aplicam.
 */

const NEGADO = 'Sessão expirada. Renove o acesso.';

function assinatura(permissoes, escopos) {
  return JSON.stringify([
    [...permissoes].sort(),
    escopos.map((e) => `${e.p}|${e.t}|${e.i ?? ''}`).sort(),
  ]);
}

async function conferir(usuarioId, familiaId, principal) {
  // Uma só consulta: estado, sessão, permissões e vínculos saem do mesmo SELECT.
  const estado = await usuarioRepo.buscarEstadoDaSessao(usuarioId, familiaId);
  if (!estado || !estado.ativo || estado.removido_em) return null;
  if (familiaId && !estado.sessao_ativa) return null;

  const atuais = assinatura(
    estado.permissoes,
    estado.vinculos.map((v) => ({ p: v.perfil, t: v.escopo_tipo, i: v.escopo_id === null ? null : String(v.escopo_id) })),
  );
  if (atuais !== assinatura(principal.perms ?? [], principal.escopos ?? [])) return null;
  return { deveTrocarSenha: estado.deve_trocar_senha };
}

/**
 * Lança 401 se o token não corresponde mais ao estado do usuário. Devolve `{ deveTrocarSenha }`:
 * a senha provisória é estado do banco (um reset muda sem o token mudar), não claim do JWT.
 */
export async function validar(principal) {
  const usuarioId = String(principal.sub);
  const familiaId = principal.fam ?? null;
  const sig = createHash('sha1')
    .update(assinatura(principal.perms ?? [], principal.escopos ?? []))
    .digest('hex');
  const chave = `${usuarioId}|${familiaId ?? ''}|${sig}`;

  const estado = await sessaoCache.obter(chave, usuarioId, () => conferir(usuarioId, familiaId, principal));
  if (!estado) throw new NaoAutenticadoError(NEGADO);
  return estado;
}

export default { validar };
