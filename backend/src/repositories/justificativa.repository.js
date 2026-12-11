import { query } from '../config/database.js';

/**
 * Justificativas de divergência (RN-27/28/29).
 *
 * Sem UNIQUE em `item_resultado_id`: uma reprovação não apaga a tentativa
 * anterior, gera uma nova linha. O histórico de quem tentou o quê é parte da
 * prova, não ruído a limpar.
 */

const COLUNAS = `
  j.id, j.item_resultado_id, j.motivo_id, j.observacao, j.quantidade_justificada,
  j.usuario_id, j.status, j.avaliada_por, j.avaliada_em, j.parecer,
  j.created_at, j.updated_at`;

export async function listarPorItem(itemResultadoId) {
  const { rows } = await query(
    `SELECT ${COLUNAS},
            m.codigo AS motivo_codigo, m.nome AS motivo_nome,
            u.nome AS usuario_nome, av.nome AS avaliada_por_nome
       FROM auditoria_justificativas j
       JOIN motivos_divergencia m ON m.id = j.motivo_id
       JOIN usuarios u ON u.id = j.usuario_id
       LEFT JOIN usuarios av ON av.id = j.avaliada_por
      WHERE j.item_resultado_id = $1
      ORDER BY j.id DESC`,
    [itemResultadoId],
  );
  return rows;
}

/** Todas as justificativas de uma auditoria, com o produto de cada item — para o relatório final. */
export async function listarPorAuditoria(auditoriaId) {
  const { rows } = await query(
    `SELECT ${COLUNAS},
            m.codigo AS motivo_codigo, m.nome AS motivo_nome,
            u.nome AS usuario_nome, av.nome AS avaliada_por_nome,
            p.id AS produto_id, p.codigo_produto, p.descricao AS produto_descricao
       FROM auditoria_justificativas j
       JOIN auditoria_itens_resultado r ON r.id = j.item_resultado_id
       JOIN produtos p ON p.id = r.produto_id
       JOIN motivos_divergencia m ON m.id = j.motivo_id
       JOIN usuarios u ON u.id = j.usuario_id
       LEFT JOIN usuarios av ON av.id = j.avaliada_por
      WHERE r.auditoria_id = $1
      ORDER BY r.id, j.id DESC`,
    [auditoriaId],
  );
  return rows;
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, r.auditoria_id, r.exige_justificativa, r.exige_evidencia,
            r.status_tratativa AS item_status_tratativa, r.divergencia_quantidade,
            p.codigo_produto, p.descricao AS produto_descricao
       FROM auditoria_justificativas j
       JOIN auditoria_itens_resultado r ON r.id = j.item_resultado_id
       JOIN produtos p ON p.id = r.produto_id
      WHERE j.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/** Trava a justificativa para avaliação, junto do item que ela sustenta. */
export async function travarParaAvaliacao(id, client) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS}, r.auditoria_id
       FROM auditoria_justificativas j
       JOIN auditoria_itens_resultado r ON r.id = j.item_resultado_id
      WHERE j.id = $1
      FOR UPDATE OF j`,
    [id],
  );
  return rows[0] ?? null;
}

export async function criar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_justificativas
       (item_resultado_id, motivo_id, observacao, quantidade_justificada,
        usuario_id, created_by, updated_by)
     VALUES ($1,$2,$3,$4,$5,$5,$5)
     RETURNING ${COLUNAS.replaceAll('j.', '')}`,
    [
      dados.item_resultado_id, dados.motivo_id, dados.observacao ?? null,
      dados.quantidade_justificada ?? null, dados.autor_id,
    ],
  );
  return rows[0];
}

/** Só chega aqui quando o service já confirmou status = PENDENTE (RN-29). */
export async function editar(id, dados, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_justificativas SET
        motivo_id = $2, observacao = $3, quantidade_justificada = $4, updated_by = $5
      WHERE id = $1 AND status = 'PENDENTE'
      RETURNING ${COLUNAS.replaceAll('j.', '')}`,
    [id, dados.motivo_id, dados.observacao ?? null, dados.quantidade_justificada ?? null, dados.autor_id],
  );
  return rows[0] ?? null;
}

export async function avaliar(id, { decisao, parecer, avaliadorId }, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_justificativas SET
        status = $2, avaliada_por = $3, avaliada_em = now(), parecer = $4, updated_by = $3
      WHERE id = $1 AND status = 'PENDENTE'
      RETURNING ${COLUNAS.replaceAll('j.', '')}`,
    [id, decisao, avaliadorId, parecer ?? null],
  );
  return rows[0] ?? null;
}

/** Itens com `exige_justificativa` sem uma justificativa APROVADA (RN-30 #5). */
export async function itensPendentes(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT r.id, r.produto_id
       FROM auditoria_itens_resultado r
      WHERE r.auditoria_id = $1
        AND r.exige_justificativa
        AND NOT EXISTS (
          SELECT 1 FROM auditoria_justificativas j
           WHERE j.item_resultado_id = r.id AND j.status = 'APROVADA'
        )`,
    [auditoriaId],
  );
  return rows;
}

export async function contarPendentes(auditoriaId, { client } = {}) {
  const pendentes = await itensPendentes(auditoriaId, { client });
  return pendentes.length;
}

export default {
  listarPorItem,
  listarPorAuditoria,
  buscarPorId,
  travarParaAvaliacao,
  criar,
  editar,
  avaliar,
  itensPendentes,
  contarPendentes,
};
