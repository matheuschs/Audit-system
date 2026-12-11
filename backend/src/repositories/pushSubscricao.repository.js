import { query } from '../config/database.js';

/**
 * Inscrições de push web (`PushManager.subscribe()`) — um endpoint por
 * navegador/dispositivo, nunca por usuário.
 */

const COLUNAS = 'id, usuario_id, endpoint, chave_p256dh, chave_auth, user_agent, created_at';

/**
 * `endpoint` é único no navegador que o gerou — reinscrever (permissão
 * concedida de novo depois de revogada, por exemplo) reaproveita a mesma
 * linha. O `usuario_id` do `DO UPDATE` é de propósito: se o mesmo
 * navegador/dispositivo reinscrever logado como outra pessoa, o dono da
 * inscrição passa a ser quem está logado agora, não quem inscreveu primeiro.
 */
export async function criar(dados, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO push_subscricoes (usuario_id, endpoint, chave_p256dh, chave_auth, user_agent)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET
       usuario_id = EXCLUDED.usuario_id,
       chave_p256dh = EXCLUDED.chave_p256dh,
       chave_auth = EXCLUDED.chave_auth,
       user_agent = EXCLUDED.user_agent
     RETURNING ${COLUNAS}`,
    [dados.usuarioId, dados.endpoint, dados.chaveP256dh, dados.chaveAuth, dados.userAgent ?? null],
  );
  return rows[0];
}

/** Cancelamento pedido pelo próprio usuário — só remove o que é dele. */
export async function remover({ usuarioId, endpoint }) {
  const { rowCount } = await query(
    'DELETE FROM push_subscricoes WHERE usuario_id = $1 AND endpoint = $2',
    [usuarioId, endpoint],
  );
  return rowCount > 0;
}

/** Limpeza de inscrição morta (404/410 do serviço de push) — não é ação do usuário. */
export async function removerPorEndpoint(endpoint) {
  await query('DELETE FROM push_subscricoes WHERE endpoint = $1', [endpoint]);
}

export async function listarPorUsuario(usuarioId) {
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM push_subscricoes WHERE usuario_id = $1 ORDER BY created_at`,
    [usuarioId],
  );
  return rows;
}

export default { criar, remover, removerPorEndpoint, listarPorUsuario };
