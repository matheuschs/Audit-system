import { query } from '../config/database.js';

/**
 * Feedback do gestor sobre o desempenho de um auditor (Fase 9, seção 26).
 *
 * Sem UPDATE de conteúdo: uma vez escrito, um feedback não muda de teor
 * silenciosamente embaixo de quem já leu (a mesma preocupação do parecer de
 * uma justificativa). A exclusão marca `deleted_at`/`deleted_by` em vez de
 * apagar — só o próprio autor pode remover (checado no service).
 */

const COLUNAS = `
  f.id, f.auditor_id, f.gestor_id, f.auditoria_id, f.tipo, f.conteudo,
  f.lido_em, f.created_at`;

/** Os feedbacks recebidos por um auditor — o que "Meu Desempenho" lê. */
export async function listarDoAuditor(auditorId, { limite = 20 } = {}) {
  const { rows } = await query(
    `SELECT ${COLUNAS}, u.nome AS gestor_nome, a.numero AS auditoria_numero
       FROM auditor_feedbacks f
       JOIN usuarios u ON u.id = f.gestor_id
       LEFT JOIN auditorias a ON a.id = f.auditoria_id
      WHERE f.auditor_id = $1 AND f.deleted_at IS NULL
      ORDER BY f.created_at DESC
      LIMIT $2`,
    [auditorId, limite],
  );
  return rows;
}

export async function buscarPorId(id) {
  const { rows } = await query(
    `SELECT ${COLUNAS} FROM auditor_feedbacks f WHERE f.id = $1 AND f.deleted_at IS NULL`,
    [id],
  );
  return rows[0] ?? null;
}

export async function registrar(dados) {
  const { rows } = await query(
    `INSERT INTO auditor_feedbacks (auditor_id, gestor_id, auditoria_id, tipo, conteudo)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, auditor_id, gestor_id, auditoria_id, tipo, conteudo, created_at`,
    [dados.auditor_id, dados.gestor_id, dados.auditoria_id ?? null, dados.tipo, dados.conteudo],
  );
  return rows[0];
}

/** Marca como lido na primeira vez que o auditor abre — idempotente. */
export async function marcarLido(id) {
  await query(
    `UPDATE auditor_feedbacks SET lido_em = COALESCE(lido_em, now()) WHERE id = $1`,
    [id],
  );
}

export async function excluir(id, { autorId }) {
  await query(
    `UPDATE auditor_feedbacks SET deleted_at = now(), deleted_by = $2 WHERE id = $1`,
    [id, autorId],
  );
}

export default { listarDoAuditor, buscarPorId, registrar, marcarLido, excluir };
