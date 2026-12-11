import { query } from '../config/database.js';

/** Reabertura de auditoria finalizada (RN-33). */

const COLUNAS = `
  rb.id, rb.auditoria_id, rb.motivo, rb.autorizado_por, rb.status_anterior,
  rb.reencerrada_em, rb.created_at`;

export async function listar(auditoriaId) {
  const { rows } = await query(
    `SELECT ${COLUNAS}, u.nome AS autorizado_por_nome
       FROM auditoria_reaberturas rb
       JOIN usuarios u ON u.id = rb.autorizado_por
      WHERE rb.auditoria_id = $1
      ORDER BY rb.id DESC`,
    [auditoriaId],
  );
  return rows;
}

export async function contar(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    'SELECT count(*)::int AS total FROM auditoria_reaberturas WHERE auditoria_id = $1',
    [auditoriaId],
  );
  return rows[0].total;
}

export async function registrar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_reaberturas
       (auditoria_id, motivo, autorizado_por, status_anterior, resultado_congelado, ip)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::inet)
     RETURNING ${COLUNAS.replaceAll('rb.', '')}`,
    [
      dados.auditoria_id, dados.motivo, dados.autor_id, dados.status_anterior,
      JSON.stringify(dados.resultado_congelado), dados.ip ?? null,
    ],
  );
  return rows[0];
}

/** A reabertura mais recente ainda sem reencerramento — para marcar quando fechar de novo. */
export async function abertaAtual(auditoriaId, { client }) {
  const { rows } = await client.query(
    `SELECT id FROM auditoria_reaberturas
      WHERE auditoria_id = $1 AND reencerrada_em IS NULL
      ORDER BY id DESC LIMIT 1
      FOR UPDATE`,
    [auditoriaId],
  );
  return rows[0] ?? null;
}

export async function marcarReencerrada(id, { client }) {
  await client.query(
    'UPDATE auditoria_reaberturas SET reencerrada_em = now() WHERE id = $1',
    [id],
  );
}

export default { listar, contar, registrar, abertaAtual, marcarReencerrada };
