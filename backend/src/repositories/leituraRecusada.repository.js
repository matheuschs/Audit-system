import { query } from '../config/database.js';

/**
 * Leituras que o aparelho teve recusadas em definitivo (RN-70).
 *
 * Não toca em `auditoria_scans`: uma recusada só vira leitura quando o gestor a vincula, e aí quem
 * grava é o fluxo canônico do scan. Aqui só vive a pendência e o seu desfecho.
 */

const COLUNAS = `
  l.id, l.auditoria_id, l.client_uuid, l.area_id, l.area_nome, l.codigo_lido, l.quantidade,
  l.tipo_entrada, l.lido_em, l.usuario_id, u.nome AS usuario_nome, l.dispositivo_id,
  l.motivo_recusa, l.mensagem_recusa, l.estado, l.resolvido_por, l.resolvido_em,
  l.resolucao_area_id, l.scan_id, l.resolucao_motivo, l.created_at`;

/** Insere o lote; o que já existia (mesmo `client_uuid` na auditoria) volta em `duplicados`. */
export async function registrarLote({ auditoriaId, usuarioId, dispositivoId }, itens, { client }) {
  if (!itens.length) return [];
  const { rows } = await client.query(
    `INSERT INTO auditoria_leituras_recusadas
       (auditoria_id, client_uuid, area_id, area_nome, codigo_lido, quantidade, tipo_entrada,
        lido_em, usuario_id, dispositivo_id, motivo_recusa, mensagem_recusa)
     SELECT $1, t.client_uuid, t.area_id, t.area_nome, t.codigo_lido, t.quantidade, t.tipo_entrada,
            t.lido_em, $2, $3, t.motivo, t.mensagem
       FROM UNNEST($4::uuid[], $5::bigint[], $6::text[], $7::text[], $8::numeric[], $9::text[],
                   $10::timestamptz[], $11::text[], $12::text[])
         AS t(client_uuid, area_id, area_nome, codigo_lido, quantidade, tipo_entrada, lido_em,
              motivo, mensagem)
     ON CONFLICT (auditoria_id, client_uuid) DO NOTHING
     RETURNING client_uuid`,
    [
      auditoriaId, usuarioId, dispositivoId ?? null,
      itens.map((i) => i.client_uuid),
      itens.map((i) => i.area_id ?? null),
      itens.map((i) => i.area_nome ?? null),
      itens.map((i) => i.codigo_lido),
      itens.map((i) => i.quantidade),
      itens.map((i) => i.tipo_entrada),
      itens.map((i) => i.lido_em),
      itens.map((i) => i.motivo_recusa),
      itens.map((i) => i.mensagem_recusa ?? null),
    ],
  );
  return rows.map((r) => r.client_uuid);
}

export async function listar(auditoriaId, { estado } = {}, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, a.nome AS area_atual_nome
       FROM auditoria_leituras_recusadas l
       JOIN usuarios u ON u.id = l.usuario_id
       LEFT JOIN auditoria_areas a ON a.id = l.area_id
      WHERE l.auditoria_id = $1 AND ($2::text IS NULL OR l.estado = $2)
      ORDER BY l.lido_em, l.id`,
    [auditoriaId, estado ?? null],
  );
  return rows;
}

/** Com FOR UPDATE: duas pessoas resolvendo a mesma leitura não a gravam duas vezes. */
export async function buscarParaResolver(auditoriaId, id, { client }) {
  const { rows } = await client.query(
    `SELECT ${COLUNAS}
       FROM auditoria_leituras_recusadas l
       JOIN usuarios u ON u.id = l.usuario_id
      WHERE l.auditoria_id = $1 AND l.id = $2
      FOR UPDATE OF l`,
    [auditoriaId, id],
  );
  return rows[0] ?? null;
}

export async function marcarResolvida(
  id, { estado, autorId, areaId = null, scanId = null, motivo = null }, { client },
) {
  const { rows } = await client.query(
    `UPDATE auditoria_leituras_recusadas
        SET estado = $2, resolvido_por = $3, resolvido_em = now(),
            resolucao_area_id = $4, scan_id = $5, resolucao_motivo = $6
      WHERE id = $1 AND estado = 'ABERTA'
      RETURNING id`,
    [id, estado, autorId, areaId, scanId, motivo],
  );
  return rows[0] ?? null;
}

export async function contarAbertas(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS total FROM auditoria_leituras_recusadas
      WHERE auditoria_id = $1 AND estado = 'ABERTA'`,
    [auditoriaId],
  );
  return rows[0].total;
}

export default { registrarLote, listar, buscarParaResolver, marcarResolvida, contarAbertas };
