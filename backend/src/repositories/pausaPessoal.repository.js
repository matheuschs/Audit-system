import { query } from '../config/database.js';

/** Pausa pessoal do auditor (migration 042): uma aberta por auditoria e usuário. */

export async function abertaDoUsuario(auditoriaId, usuarioId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, iniciada_em FROM auditoria_pausas_pessoais
      WHERE auditoria_id = $1 AND usuario_id = $2 AND encerrada_em IS NULL`,
    [auditoriaId, usuarioId],
  );
  return rows[0] ?? null;
}

/** Abre a pausa. Idempotente: se já há uma aberta, devolve a existente (`criada: false`). */
export async function iniciar(auditoriaId, usuarioId, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_pausas_pessoais (auditoria_id, usuario_id)
     VALUES ($1, $2)
     ON CONFLICT (auditoria_id, usuario_id) WHERE encerrada_em IS NULL DO NOTHING
     RETURNING id, iniciada_em`,
    [auditoriaId, usuarioId],
  );
  if (rows[0]) return { ...rows[0], criada: true };
  return { ...(await abertaDoUsuario(auditoriaId, usuarioId, { client })), criada: false };
}

/** Fecha a pausa aberta. Devolve `null` se não havia nenhuma. */
export async function encerrar(auditoriaId, usuarioId, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_pausas_pessoais SET encerrada_em = now()
      WHERE auditoria_id = $1 AND usuario_id = $2 AND encerrada_em IS NULL
      RETURNING id, iniciada_em, encerrada_em`,
    [auditoriaId, usuarioId],
  );
  return rows[0] ?? null;
}

/** Contagem encerrada: nenhuma pausa pessoal pode ficar aberta para sempre. */
export async function encerrarTodas(auditoriaId, { client }) {
  const { rowCount } = await client.query(
    `UPDATE auditoria_pausas_pessoais SET encerrada_em = now()
      WHERE auditoria_id = $1 AND encerrada_em IS NULL`,
    [auditoriaId],
  );
  return rowCount;
}

export default { abertaDoUsuario, iniciar, encerrar, encerrarTodas };
