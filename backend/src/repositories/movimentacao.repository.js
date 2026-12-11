import { query } from '../config/database.js';

/**
 * Movimentações ocorridas durante a auditoria (RN-15).
 *
 * Uma nota fiscal recebida no meio do inventário já mudou o estoque físico e
 * ainda não mudou o teórico. Sem registrar isso, a diferença aparece como
 * divergência e alguém passa a tarde procurando um problema que não existe.
 *
 * Movimentação não é apagada, é **desconsiderada**: a que foi registrada e
 * depois descartada é informação de auditoria — mostra que alguém achou que
 * ela existia.
 */

const COLUNAS = `
  m.id, m.auditoria_id, m.produto_id, m.tipo, m.origem, m.quantidade,
  m.documento, m.ocorrido_em, m.considerada, m.observacao, m.id_externo,
  m.registrado_por, m.created_at`;

export async function listar(auditoriaId, { produtoId, apenasConsideradas } = {}) {
  const condicoes = ['m.auditoria_id = $1'];
  const parametros = [auditoriaId];

  if (produtoId) {
    parametros.push(produtoId);
    condicoes.push(`m.produto_id = $${parametros.length}`);
  }
  if (apenasConsideradas) condicoes.push('m.considerada');

  const { rows } = await query(
    `SELECT ${COLUNAS},
            p.codigo_produto, p.descricao AS produto_descricao,
            u.nome AS registrado_por_nome
       FROM auditoria_movimentacoes m
       JOIN produtos p ON p.id = m.produto_id
       LEFT JOIN usuarios u ON u.id = m.registrado_por
      WHERE ${condicoes.join(' AND ')}
      ORDER BY m.ocorrido_em DESC, m.id DESC`,
    parametros,
  );
  return rows;
}

/**
 * @param dados.id_externo  identificador da movimentação no ERP de origem —
 *   só vem preenchido em `origem: 'ERP'`. É o que torna o poller idempotente
 *   (índice único parcial em `(auditoria_id, id_externo)`): reentregar o
 *   mesmo evento não duplica a movimentação, gera violação de unicidade que o
 *   chamador trata como "já processado".
 */
export async function criar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_movimentacoes
       (auditoria_id, produto_id, tipo, origem, quantidade, documento,
        ocorrido_em, observacao, registrado_por, id_externo)
     VALUES ($1,$2,$3,COALESCE($4,'MANUAL'),$5,$6,$7,$8,$9,$10)
     RETURNING ${COLUNAS.replaceAll('m.', '')}`,
    [
      dados.auditoria_id, dados.produto_id, dados.tipo, dados.origem ?? null,
      dados.quantidade, dados.documento ?? null, dados.ocorrido_em,
      dados.observacao ?? null, dados.autor_id ?? null, dados.id_externo ?? null,
    ],
  );
  return rows[0];
}

export async function definirConsiderada(id, auditoriaId, considerada, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_movimentacoes
        SET considerada = $3
      WHERE id = $1 AND auditoria_id = $2
      RETURNING ${COLUNAS.replaceAll('m.', '')}`,
    [id, auditoriaId, considerada],
  );
  return rows[0] ?? null;
}

export async function resumo(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE considerada)::int AS consideradas,
            count(DISTINCT produto_id)::int AS produtos,
            COALESCE(SUM(quantidade) FILTER (WHERE tipo='ENTRADA' AND considerada), 0) AS entradas,
            COALESCE(SUM(quantidade) FILTER (WHERE tipo='SAIDA'   AND considerada), 0) AS saidas
       FROM auditoria_movimentacoes
      WHERE auditoria_id = $1`,
    [auditoriaId],
  );
  return rows[0];
}

export default { listar, criar, definirConsiderada, resumo };
