import { query } from '../config/database.js';

/** Etapas de aprovação (RN-30 #6). Decisão registrada é definitiva por linha. */

const COLUNAS = `
  ap.id, ap.auditoria_id, ap.etapa, ap.ordem, ap.usuario_id,
  ap.decisao, ap.observacao, ap.decidida_em`;

export async function listar(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS}, u.nome AS usuario_nome
       FROM auditoria_aprovacoes ap
       JOIN usuarios u ON u.id = ap.usuario_id
      WHERE ap.auditoria_id = $1
      ORDER BY ap.ordem`,
    [auditoriaId],
  );
  return rows;
}

export async function registrar(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO auditoria_aprovacoes
       (auditoria_id, etapa, ordem, usuario_id, decisao, observacao, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7::inet)
     RETURNING ${COLUNAS.replaceAll('ap.', '')}`,
    [
      dados.auditoria_id, dados.etapa, dados.ordem, dados.autor_id,
      dados.decisao, dados.observacao ?? null, dados.ip ?? null,
    ],
  );
  return rows[0];
}

/**
 * Descarta a cadeia inteira de aprovações desta auditoria.
 *
 * Usado quando uma etapa reprova ou devolve: uma aprovação anterior refletia
 * o estado do resultado NAQUELE momento. Depois de mexer no que foi
 * justificado ou recalculado, ela vira uma afirmação sobre um estado que já
 * não existe — mantê-la seria pior do que pedir a decisão de novo.
 */
export async function reiniciar(auditoriaId, { client }) {
  const { rowCount } = await client.query(
    'DELETE FROM auditoria_aprovacoes WHERE auditoria_id = $1',
    [auditoriaId],
  );
  return rowCount;
}

export default { listar, registrar, reiniciar };
