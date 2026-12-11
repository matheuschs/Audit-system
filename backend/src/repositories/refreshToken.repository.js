import { query } from '../config/database.js';
import sessaoCache from '../services/auth/sessaoCache.js';

/**
 * Refresh tokens.
 *
 * O token em si nunca é persistido — apenas o SHA-256. Vazamento do banco não
 * entrega sessões ativas, do mesmo modo que não entrega senhas.
 */

export async function criar(
  { usuarioId, tokenHash, familiaId, expiraEm, userAgent, ip, substituiId },
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO refresh_tokens (usuario_id, token_hash, familia_id, expira_em, user_agent, ip)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, familia_id, expira_em`,
    [usuarioId, tokenHash, familiaId, expiraEm, userAgent ?? null, ip ?? null],
  );
  const criado = rows[0];

  if (substituiId) {
    await executor.query(
      `UPDATE refresh_tokens SET substituido_por = $2 WHERE id = $1`,
      [substituiId, criado.id],
    );
  }
  return criado;
}

/**
 * @param {{ client?: object, paraAtualizar?: boolean }} opcoes
 *   `paraAtualizar` trava a linha (FOR UPDATE) — usado na rotação para que
 *   duas renovações simultâneas do mesmo token não emitam dois pares válidos.
 */
export async function buscarPorHash(tokenHash, { client, paraAtualizar = false } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT rt.id, rt.usuario_id, rt.familia_id, rt.expira_em, rt.revogado_em,
            u.ativo AS usuario_ativo, u.deleted_at AS usuario_removido_em
       FROM refresh_tokens rt
       JOIN usuarios u ON u.id = rt.usuario_id
      WHERE rt.token_hash = $1
      ${paraAtualizar ? 'FOR UPDATE OF rt' : ''}`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function revogar(id, motivo, { client } = {}) {
  const executor = client ?? { query };
  const { rowCount, rows } = await executor.query(
    `UPDATE refresh_tokens
        SET revogado_em = now(), motivo_revogacao = $2
      WHERE id = $1 AND revogado_em IS NULL
      RETURNING usuario_id`,
    [id, motivo],
  );
  if (rowCount > 0) sessaoCache.invalidarUsuario(rows[0].usuario_id, client);
  return rowCount > 0;
}

/**
 * Revoga a família inteira.
 *
 * Chamado quando um token já revogado é reapresentado: ou o dispositivo do
 * usuário está com uma cópia antiga, ou alguém roubou o token. Nos dois casos
 * a resposta correta é derrubar a cadeia toda e exigir novo login.
 */
export async function revogarFamilia(familiaId, motivo, { client } = {}) {
  const executor = client ?? { query };
  const { rowCount, rows } = await executor.query(
    `UPDATE refresh_tokens
        SET revogado_em = now(), motivo_revogacao = $2
      WHERE familia_id = $1 AND revogado_em IS NULL
      RETURNING usuario_id`,
    [familiaId, motivo],
  );
  if (rowCount > 0) sessaoCache.invalidarUsuario(rows[0].usuario_id, client);
  return rowCount;
}

export async function revogarTodosDoUsuario(usuarioId, motivo, { client } = {}) {
  const executor = client ?? { query };
  const { rowCount } = await executor.query(
    `UPDATE refresh_tokens
        SET revogado_em = now(), motivo_revogacao = $2
      WHERE usuario_id = $1 AND revogado_em IS NULL`,
    [usuarioId, motivo],
  );
  sessaoCache.invalidarUsuario(usuarioId, client);
  return rowCount;
}

/** Higiene: remove tokens expirados há mais de 30 dias. */
export async function limparExpirados() {
  const { rowCount } = await query(
    `DELETE FROM refresh_tokens WHERE expira_em < now() - interval '30 days'`,
  );
  return rowCount;
}

export default {
  criar,
  buscarPorHash,
  revogar,
  revogarFamilia,
  revogarTodosDoUsuario,
  limparExpirados,
};
