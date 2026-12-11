import { query } from '../config/database.js';

export async function listar() {
  const { rows } = await query(
    `SELECT p.id, p.codigo, p.nome, p.descricao, p.sistema, p.ativo, p.ordem,
            COALESCE(
              (SELECT json_agg(pm.codigo ORDER BY pm.codigo)
                 FROM perfis_permissoes pp
                 JOIN permissoes pm ON pm.id = pp.permissao_id
                WHERE pp.perfil_id = p.id),
              '[]'::json) AS permissoes
       FROM perfis p
      WHERE p.ativo
      ORDER BY p.ordem, p.nome`,
  );
  return rows;
}

export async function buscarPorCodigo(codigo, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, sistema, ativo FROM perfis WHERE codigo = $1`,
    [codigo],
  );
  return rows[0] ?? null;
}

export async function buscarPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, sistema, ativo FROM perfis WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function listarPermissoes() {
  const { rows } = await query(
    `SELECT id, codigo, modulo, descricao FROM permissoes ORDER BY modulo, ordem, codigo`,
  );
  return rows;
}

export default { listar, buscarPorCodigo, buscarPorId, listarPermissoes };
