import { query } from '../config/database.js';
import { decodificarCursor, montarPagina } from './base/paginacao.js';

/**
 * Snapshot do estoque teórico.
 *
 * Depois de congelado, o banco recusa qualquer INSERT/UPDATE/DELETE nos itens
 * (trigger `snapshot_itens_imutaveis`). Este repositório escreve apenas na
 * janela em que a auditoria ainda está em preparação.
 */

export async function criarVersao(
  { auditoriaId, importacaoId, origem, autorId },
  { client },
) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_snapshots (auditoria_id, versao, importacao_id, origem, gerado_por)
     SELECT $1,
            COALESCE(MAX(versao), 0) + 1,
            $2, COALESCE($3, 'ARQUIVO'), $4
       FROM auditoria_snapshots WHERE auditoria_id = $1
     RETURNING id, auditoria_id, versao, gerado_em`,
    [auditoriaId, importacaoId ?? null, origem ?? null, autorId ?? null],
  );
  return rows[0];
}

/**
 * Insere os itens em lote.
 *
 * Um único INSERT com UNNEST em vez de N inserts: para 50 mil linhas, a
 * diferença é de minutos para segundos (seção 48 do briefing).
 */
export async function inserirItens(snapshotId, itens, { client }) {
  if (!itens.length) return 0;

  const { rowCount } = await client.query(
    `INSERT INTO auditoria_snapshot_itens
       (snapshot_id, produto_id, codigo_produto_origem, descricao_origem,
        quantidade, custo_unitario, preco_venda, estoque_minimo, estoque_maximo,
        linha_origem, dados_extras)
     SELECT $1, t.produto_id, t.codigo, t.descricao, t.quantidade,
            t.custo, t.preco, t.est_min, t.est_max, t.linha, t.extras
       FROM UNNEST(
              $2::bigint[], $3::text[], $4::text[], $5::numeric[], $6::numeric[],
              $7::numeric[], $8::numeric[], $9::numeric[], $10::int[], $11::jsonb[]
            ) AS t(produto_id, codigo, descricao, quantidade, custo, preco,
                   est_min, est_max, linha, extras)
     ON CONFLICT (snapshot_id, produto_id) DO NOTHING`,
    [
      snapshotId,
      itens.map((i) => i.produto_id),
      itens.map((i) => i.codigo_produto),
      itens.map((i) => i.descricao ?? null),
      itens.map((i) => i.quantidade),
      itens.map((i) => i.custo_unitario ?? 0),
      itens.map((i) => i.preco_venda ?? 0),
      itens.map((i) => i.estoque_minimo ?? null),
      itens.map((i) => i.estoque_maximo ?? null),
      itens.map((i) => i.linha ?? null),
      itens.map((i) => (i.dados_extras ? JSON.stringify(i.dados_extras) : null)),
    ],
  );
  return rowCount;
}

/**
 * Recalcula os totais e o hash de integridade a partir dos itens gravados.
 *
 * O hash é sobre o conteúdo ordenado: dois snapshots com os mesmos itens
 * produzem o mesmo hash, e qualquer alteração posterior seria detectável.
 */
export async function consolidarTotais(snapshotId, { client }) {
  const { rows } = await client.query(
    `WITH resumo AS (
       SELECT count(*)::int AS total_skus,
              COALESCE(SUM(quantidade), 0)        AS total_quantidade,
              COALESCE(SUM(valor_total_custo), 0) AS total_valor_custo,
              COALESCE(SUM(valor_total_venda), 0) AS total_valor_venda,
              encode(sha256(string_agg(
                produto_id::text || ':' || quantidade::text || ':' || custo_unitario::text,
                '|' ORDER BY produto_id
              )::bytea), 'hex') AS hash_conteudo
         FROM auditoria_snapshot_itens WHERE snapshot_id = $1
     )
     UPDATE auditoria_snapshots s
        SET total_skus        = r.total_skus,
            total_quantidade  = r.total_quantidade,
            total_valor_custo = r.total_valor_custo,
            total_valor_venda = r.total_valor_venda,
            hash_conteudo     = r.hash_conteudo
       FROM resumo r
      WHERE s.id = $1
      RETURNING s.id, s.versao, s.total_skus, s.total_quantidade,
                s.total_valor_custo, s.total_valor_venda, s.hash_conteudo`,
    [snapshotId],
  );
  return rows[0];
}

export async function congelar(snapshotId, { client }) {
  const { rows } = await client.query(
    `UPDATE auditoria_snapshots SET congelado_em = now()
      WHERE id = $1 AND congelado_em IS NULL
      RETURNING id, congelado_em, hash_conteudo, total_skus`,
    [snapshotId],
  );
  return rows[0] ?? null;
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, auditoria_id, versao, importacao_id, origem, gerado_em, gerado_por,
            congelado_em, total_skus, total_quantidade, total_valor_custo,
            total_valor_venda, hash_conteudo
       FROM auditoria_snapshots WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function ultimoDaAuditoria(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, auditoria_id, versao, congelado_em, total_skus, total_quantidade,
            total_valor_custo, total_valor_venda, hash_conteudo, gerado_em
       FROM auditoria_snapshots
      WHERE auditoria_id = $1
      ORDER BY versao DESC LIMIT 1`,
    [auditoriaId],
  );
  return rows[0] ?? null;
}

/** Remove uma versão ainda não congelada, para permitir reimportação. */
export async function descartarVersaoNaoCongelada(snapshotId, { client }) {
  const { rowCount } = await client.query(
    `DELETE FROM auditoria_snapshots WHERE id = $1 AND congelado_em IS NULL`,
    [snapshotId],
  );
  return rowCount > 0;
}

export async function listarItens(snapshotId, { cursor, limite, q }) {
  const parametros = [snapshotId];
  let filtro = '';

  if (q) {
    parametros.push(`%${q}%`);
    filtro += ` AND (i.codigo_produto_origem ILIKE $${parametros.length}
                     OR i.descricao_origem ILIKE $${parametros.length})`;
  }

  const idCursor = decodificarCursor(cursor);
  if (idCursor) {
    parametros.push(idCursor);
    filtro += ` AND i.id > $${parametros.length}`;
  }

  parametros.push(limite + 1);

  const { rows } = await query(
    `SELECT i.id, i.produto_id, i.codigo_produto_origem, i.descricao_origem,
            i.quantidade, i.custo_unitario, i.preco_venda,
            i.valor_total_custo, i.valor_total_venda, i.linha_origem,
            p.descricao AS produto_descricao
       FROM auditoria_snapshot_itens i
       JOIN produtos p ON p.id = i.produto_id
      WHERE i.snapshot_id = $1 ${filtro}
      ORDER BY i.id
      LIMIT $${parametros.length}`,
    parametros,
  );

  return montarPagina(rows, limite);
}

export default {
  criarVersao,
  inserirItens,
  consolidarTotais,
  congelar,
  buscarPorId,
  ultimoDaAuditoria,
  descartarVersaoNaoCongelada,
  listarItens,
};
