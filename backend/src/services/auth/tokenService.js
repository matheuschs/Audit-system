import { createHash, randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

import env from '../../config/env.js';
import { NaoAutenticadoError } from '../../errors/AppError.js';
import { expiraEm } from '../../utils/duracao.js';

/**
 * Emissão e verificação de tokens.
 *
 * Access token  → JWT curto (15 min), carrega permissões e escopos resolvidos.
 * Refresh token → valor opaco aleatório, guardado apenas como SHA-256 e
 *                 rotacionado a cada uso.
 *
 * O access token carrega as permissões para que a autorização não precise
 * consultar o banco a cada requisição. O preço é a janela de propagação:
 * revogar uma permissão só surte efeito no próximo refresh — no máximo 15
 * minutos. Aceitável, e documentado aqui para não virar surpresa.
 */

const EMISSOR = 'stocklens';
const SUB_VALIDO = /^[1-9]\d{0,18}$/;
const BIGINT_MAX = 9223372036854775807n;

export function gerarAccessToken({ usuario, permissoes, vinculos, familiaId }) {
  const payload = {
    sub: String(usuario.id),
    nome: usuario.nome,
    email: usuario.email,
    perms: permissoes,
    escopos: vinculos.map((v) => ({
      p: v.perfil,
      t: v.escopo_tipo,
      i: v.escopo_id === null ? null : String(v.escopo_id),
    })),
    // Sessão (família do refresh token) a que este access pertence: o `authenticate` confere que ela
    // segue viva (sessaoService).
    fam: familiaId,
    jti: randomUUID(),
  };

  return jwt.sign(payload, env.JWT_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES,
    issuer: EMISSOR,
    audience: 'api',
  });
}

export function verificarAccessToken(token) {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET, {
      issuer: EMISSOR, audience: 'api', algorithms: ['HS256'],
    });
    // `sub` é o id do usuário e vai direto para consultas BIGINT: um valor que não seja id
    // (assinado com o segredo certo, mas de outro emissor/versão) seria 500 no banco.
    if (typeof payload.sub !== 'string' || !SUB_VALIDO.test(payload.sub) || BigInt(payload.sub) > BIGINT_MAX) {
      throw new NaoAutenticadoError('Token de acesso inválido.');
    }
    return payload;
  } catch (erro) {
    if (erro instanceof NaoAutenticadoError) throw erro;
    if (erro.name === 'TokenExpiredError') {
      throw new NaoAutenticadoError('Sessão expirada. Renove o acesso.');
    }
    throw new NaoAutenticadoError('Token de acesso inválido.');
  }
}

/**
 * Gera um refresh token opaco.
 * @returns {{ token: string, hash: string, familiaId: string, expiraEm: Date }}
 */
export function gerarRefreshToken({ familiaId } = {}) {
  const token = randomBytes(64).toString('base64url');
  return {
    token,
    hash: hashRefreshToken(token),
    familiaId: familiaId ?? randomUUID(),
    expiraEm: expiraEm(env.JWT_REFRESH_EXPIRES),
  };
}

export function hashRefreshToken(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export default {
  gerarAccessToken,
  verificarAccessToken,
  gerarRefreshToken,
  hashRefreshToken,
};
