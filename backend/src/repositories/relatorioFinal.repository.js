import { query } from '../config/database.js';

/**
 * Dados do e-mail "relatório do resultado" (auditoria finalizada). Lê só
 * `auditoria_itens_resultado` e as tabelas da execução; nada é recalculado aqui.
 *
 * Roda dentro da transação do encerramento (`client`), logo antes da mudança de status.
 */

const DIVERGENTE = `r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')`;

export async function totais(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT count(*)::int AS skus,
            count(*) FILTER (WHERE NOT (${DIVERGENTE}))::int AS conformes,
            count(*) FILTER (WHERE r.classificacao = 'FALTA')::int AS skus_falta,
            count(*) FILTER (WHERE r.classificacao = 'SOBRA')::int AS skus_sobra,
            count(*) FILTER (WHERE r.criticidade_codigo = 'CRITICA' AND ${DIVERGENTE})::int AS criticas,
            COALESCE(sum(r.quantidade_teorica_ajustada), 0)::numeric AS unidades_esperadas,
            COALESCE(sum(r.quantidade_final), 0)::numeric AS unidades_contadas,
            COALESCE(sum(GREATEST(COALESCE(r.quantidade_teorica_ajustada, 0) - COALESCE(r.quantidade_final, 0), 0)), 0)::numeric AS unidades_falta,
            COALESCE(sum(GREATEST(COALESCE(r.quantidade_final, 0) - COALESCE(r.quantidade_teorica_ajustada, 0), 0)), 0)::numeric AS unidades_sobra,
            COALESCE(sum(abs(r.valor_divergencia_custo)) FILTER (WHERE r.classificacao = 'FALTA'), 0)::numeric AS valor_falta,
            COALESCE(sum(abs(r.valor_divergencia_custo)) FILTER (WHERE r.classificacao = 'SOBRA'), 0)::numeric AS valor_sobra
       FROM auditoria_itens_resultado r
      WHERE r.auditoria_id = $1`,
    [auditoriaId],
  );
  return rows[0];
}

export async function porCategoria(auditoriaId, { limite = 5, client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT COALESCE(NULLIF(trim(p.categoria), ''), 'Sem categoria') AS categoria,
            count(*)::int AS skus_divergentes,
            COALESCE(sum(abs(r.valor_divergencia_custo)), 0)::numeric AS valor
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
      WHERE r.auditoria_id = $1 AND ${DIVERGENTE}
      GROUP BY 1
      ORDER BY valor DESC, skus_divergentes DESC
      LIMIT $2`,
    [auditoriaId, limite],
  );
  return rows;
}

export async function maioresDivergencias(auditoriaId, { limite = 5, client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT p.codigo_produto, p.descricao,
            COALESCE(r.quantidade_teorica_ajustada, 0)::numeric AS esperado,
            COALESCE(r.quantidade_final, 0)::numeric AS contado,
            abs(r.valor_divergencia_custo)::numeric AS valor
       FROM auditoria_itens_resultado r
       JOIN produtos p ON p.id = r.produto_id
      WHERE r.auditoria_id = $1 AND ${DIVERGENTE}
      ORDER BY abs(r.valor_divergencia_custo) DESC NULLS LAST, p.codigo_produto
      LIMIT $2`,
    [auditoriaId, limite],
  );
  return rows;
}

export async function execucao(auditoriaId, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT (SELECT COALESCE(array_agg(DISTINCT u.nome ORDER BY u.nome), '{}')
               FROM auditoria_participantes ap
               JOIN usuarios u ON u.id = ap.usuario_id
              WHERE ap.auditoria_id = $1 AND ap.ativo AND ap.papel = 'AUDITOR') AS auditores,
            (SELECT count(*)::int FROM auditoria_areas WHERE auditoria_id = $1) AS setores,
            (SELECT COALESCE(sum(segundos_ativo), 0)::int FROM auditoria_jornada_sessoes
              WHERE auditoria_id = $1) AS segundos_ativo,
            (SELECT count(*)::int FROM auditoria_ajustes_quantidade WHERE auditoria_id = $1) AS ajustes`,
    [auditoriaId],
  );
  return rows[0];
}

export default { totais, porCategoria, maioresDivergencias, execucao };
