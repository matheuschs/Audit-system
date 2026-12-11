import { query } from '../config/database.js';

/**
 * Evidências (RN-28).
 *
 * `auditoria_id` fica gravado em toda linha, mesmo quando o escopo é ITEM ou
 * JUSTIFICATIVA: é o que permite "todas as evidências desta auditoria" sem
 * JOIN, e é a coluna que o trigger de imutabilidade pós-encerramento lê.
 */

const COLUNAS = `
  e.id, e.auditoria_id, e.escopo, e.item_resultado_id, e.justificativa_id, e.scan_id,
  e.arquivo_nome, e.mime_type, e.tamanho_bytes, e.hash_sha256, e.descricao,
  e.enviado_por, e.created_at, e.deleted_at, e.motivo_exclusao`;

export async function criar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_evidencias
       (auditoria_id, escopo, item_resultado_id, justificativa_id, scan_id,
        arquivo_nome, arquivo_path, mime_type, tamanho_bytes, hash_sha256,
        descricao, enviado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING ${COLUNAS.replaceAll('e.', '')}`,
    [
      dados.auditoria_id, dados.escopo, dados.item_resultado_id ?? null,
      dados.justificativa_id ?? null, dados.scan_id ?? null,
      dados.arquivo_nome, dados.arquivo_path,
      dados.mime_type, dados.tamanho_bytes, dados.hash_sha256,
      dados.descricao ?? null, dados.autor_id,
    ],
  );
  return rows[0];
}

/** A foto (evidência SCAN ativa) de uma leitura, se já existe — torna o envio idempotente. */
export async function fotoDoScan(scanId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS} FROM auditoria_evidencias e
      WHERE e.scan_id = $1 AND e.escopo = 'SCAN' AND e.deleted_at IS NULL
      ORDER BY e.id LIMIT 1`,
    [scanId],
  );
  return rows[0] ?? null;
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, e.arquivo_path FROM auditoria_evidencias e WHERE e.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listar(auditoriaId, { itemResultadoId, justificativaId, escopo } = {}) {
  const condicoes = ['e.auditoria_id = $1', 'e.deleted_at IS NULL'];
  const parametros = [auditoriaId];

  if (itemResultadoId) {
    parametros.push(itemResultadoId);
    condicoes.push(`e.item_resultado_id = $${parametros.length}`);
  }
  if (justificativaId) {
    parametros.push(justificativaId);
    condicoes.push(`e.justificativa_id = $${parametros.length}`);
  }
  if (escopo) {
    parametros.push(escopo);
    condicoes.push(`e.escopo = $${parametros.length}`);
  }

  const { rows } = await query(
    `SELECT ${COLUNAS}, u.nome AS enviado_por_nome
       FROM auditoria_evidencias e
       LEFT JOIN usuarios u ON u.id = e.enviado_por
      WHERE ${condicoes.join(' AND ')}
      ORDER BY e.created_at DESC`,
    parametros,
  );
  return rows;
}

/** Como `listar`, mas inclui `arquivo_path` — só para quem vai abrir o arquivo (zip em lote). */
export async function listarComCaminho(auditoriaId) {
  const { rows } = await query(
    `SELECT ${COLUNAS}, e.arquivo_path
       FROM auditoria_evidencias e
      WHERE e.auditoria_id = $1 AND e.deleted_at IS NULL
      ORDER BY e.created_at`,
    [auditoriaId],
  );
  return rows;
}

/** Existe ao menos uma evidência ativa para este item? (RN-28) */
export async function itemTemEvidencia(itemResultadoId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT EXISTS (
       SELECT 1 FROM auditoria_evidencias
        WHERE item_resultado_id = $1 AND deleted_at IS NULL
     ) AS existe`,
    [itemResultadoId],
  );
  return rows[0].existe;
}

export async function excluir(id, { motivo, autorId }, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_evidencias
        SET deleted_at = now(), deleted_by = $2, motivo_exclusao = $3
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id, auditoria_id, arquivo_path`,
    [id, autorId, motivo],
  );
  return rows[0] ?? null;
}

export default {
  fotoDoScan, criar, buscarPorId, listar, listarComCaminho, itemTemEvidencia, excluir };
