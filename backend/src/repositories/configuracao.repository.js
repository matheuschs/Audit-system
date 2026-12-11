import { query } from '../config/database.js';

/**
 * Configurações com resolução hierárquica.
 *
 * A ordem de precedência vive nesta query, uma vez só. Espalhar o
 * "AUDITORIA vence LOJA que vence REGIONAL que vence GLOBAL" por vários
 * lugares seria garantia de divergência entre eles.
 */

const ORDEM_ESCOPO = `
  CASE escopo_tipo
    WHEN 'AUDITORIA' THEN 1
    WHEN 'LOJA'      THEN 2
    WHEN 'REGIONAL'  THEN 3
    ELSE 4
  END`;

/**
 * Filtro de escopo com numeração explícita dos parâmetros.
 * @param {number} base índice do primeiro parâmetro (auditoriaId)
 */
const filtroEscopo = (base) => `
  (   (escopo_tipo = 'AUDITORIA' AND escopo_id = $${base})
   OR (escopo_tipo = 'LOJA'      AND escopo_id = $${base + 1})
   OR (escopo_tipo = 'REGIONAL'  AND escopo_id = $${base + 2})
   OR  escopo_tipo = 'GLOBAL')`;

export async function resolver(chave, { auditoriaId, lojaId, regionalId } = {}, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT valor, escopo_tipo, escopo_id
       FROM configuracoes
      WHERE chave = $1 AND ${filtroEscopo(2)}
      ORDER BY ${ORDEM_ESCOPO}
      LIMIT 1`,
    [chave, auditoriaId ?? null, lojaId ?? null, regionalId ?? null],
  );
  return rows[0] ?? null;
}

/**
 * Resolve TODOS os parâmetros de uma vez para um contexto.
 *
 * É o que permite congelar a configuração efetiva na auditoria (RN-06) sem
 * uma query por chave — e sem risco de congelar um conjunto inconsistente,
 * lido em instantes diferentes.
 */
export async function resolverTodos({ auditoriaId, lojaId, regionalId } = {}, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT DISTINCT ON (chave) chave, valor, escopo_tipo, escopo_id
       FROM configuracoes
      WHERE ${filtroEscopo(1)}
      ORDER BY chave, ${ORDEM_ESCOPO}`,
    [auditoriaId ?? null, lojaId ?? null, regionalId ?? null],
  );

  return Object.fromEntries(rows.map((r) => [r.chave, r.valor]));
}

export async function listar({ escopoTipo = 'GLOBAL', escopoId = null } = {}) {
  const { rows } = await query(
    `SELECT id, chave, escopo_tipo, escopo_id, valor, tipo_dado, descricao,
            editavel, updated_at, updated_by
       FROM configuracoes
      WHERE escopo_tipo = $1 AND COALESCE(escopo_id, 0) = COALESCE($2::bigint, 0)
      ORDER BY chave`,
    [escopoTipo, escopoId],
  );
  return rows;
}

export async function definir(
  { chave, escopoTipo, escopoId, valor, tipoDado, autorId },
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `INSERT INTO configuracoes (chave, escopo_tipo, escopo_id, valor, tipo_dado, updated_by, created_by)
     VALUES ($1, $2, $3, $4::jsonb, COALESCE($5, 'string'), $6, $6)
     ON CONFLICT (chave, escopo_tipo, COALESCE(escopo_id, 0))
     DO UPDATE SET valor = EXCLUDED.valor, updated_by = EXCLUDED.updated_by
     RETURNING id, chave, escopo_tipo, escopo_id, valor, tipo_dado, editavel`,
    [chave, escopoTipo, escopoId ?? null, JSON.stringify(valor), tipoDado ?? null, autorId ?? null],
  );
  return rows[0];
}

export async function buscarDefinicaoGlobal(chave) {
  const { rows } = await query(
    `SELECT chave, tipo_dado, descricao, editavel
       FROM configuracoes WHERE chave = $1 AND escopo_tipo = 'GLOBAL'`,
    [chave],
  );
  return rows[0] ?? null;
}

export async function remover({ chave, escopoTipo, escopoId }, { client } = {}) {
  const executor = client ?? { query };
  const { rowCount } = await executor.query(
    `DELETE FROM configuracoes
      WHERE chave = $1 AND escopo_tipo = $2 AND COALESCE(escopo_id, 0) = COALESCE($3::bigint, 0)
        AND escopo_tipo <> 'GLOBAL'`,
    [chave, escopoTipo, escopoId ?? null],
  );
  return rowCount > 0;
}

export default { resolver, resolverTodos, listar, definir, buscarDefinicaoGlobal, remover };
