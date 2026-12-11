import { pool } from '../config/database.js';

/**
 * Erros de contagem de UMA pessoa (página da pessoa, aba Equipes).
 *
 * Três tipos são DELA, porque as tabelas guardam o usuário:
 *   · estorno           — leitura negativa (`auditoria_scans.estorna_scan_id`) que ela mesma lançou;
 *   · código não encontrado — leitura dela que não casou com o catálogo (pendente, vinculada depois
 *                          a um produto ou descartada);
 *   · ajuste na recontagem  — `auditoria_ajustes_quantidade` que ela lançou.
 * As divergências (falta, sobra, crítica) são da AUDITORIA inteira: o esquema não liga um item de
 * resultado a quem o bipou. Entram só como contexto, nas auditorias em que a pessoa atuou.
 */

/** Eventos de erro da pessoa no período, numa só forma (uma linha por evento). */
const EVENTOS = `
  SELECT 'estorno'::text AS tipo, s.auditoria_id, s.id AS ref_id, s.registrado_em AS quando,
         s.produto_id, s.area_id, s.codigo_lido,
         s.quantidade_aplicada::numeric AS quantidade, s.resolucao_motivo AS motivo,
         NULL::numeric AS anterior, NULL::numeric AS nova
    FROM auditoria_scans s
   WHERE s.usuario_id = $1 AND s.estorna_scan_id IS NOT NULL
     AND s.registrado_em BETWEEN $2 AND $3
  UNION ALL
  SELECT CASE WHEN s.status = 'PRODUTO_NAO_ENCONTRADO' THEN 'nao_pendente'
              WHEN s.status = 'DESCARTADO'             THEN 'nao_descartado'
              ELSE 'nao_resolvido' END,
         s.auditoria_id, s.id, s.registrado_em, s.produto_id, s.area_id, s.codigo_lido,
         s.quantidade_aplicada::numeric, s.resolucao_motivo, NULL::numeric, NULL::numeric
    FROM auditoria_scans s
   WHERE s.usuario_id = $1 AND s.tipo_entrada <> 'AJUSTE'
     AND (s.status IN ('PRODUTO_NAO_ENCONTRADO', 'DESCARTADO')
          OR (s.status = 'APLICADO' AND s.resolvido_em IS NOT NULL AND s.estorna_scan_id IS NULL))
     AND s.registrado_em BETWEEN $2 AND $3
  UNION ALL
  SELECT 'ajuste', q.auditoria_id, q.id, q.created_at, q.produto_id, NULL::bigint, NULL::text,
         NULL::numeric, q.motivo, q.quantidade_anterior, q.quantidade_nova
    FROM auditoria_ajustes_quantidade q
   WHERE q.usuario_id = $1 AND q.created_at BETWEEN $2 AND $3`;

/** Totais por tipo, mais o saldo de unidades dos ajustes. */
export async function totaisDeErros(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `WITH ev AS (${EVENTOS})
     SELECT tipo, count(*) AS total,
            count(DISTINCT produto_id) AS produtos,
            COALESCE(sum(GREATEST(nova - COALESCE(anterior, 0), 0)), 0) AS a_mais,
            COALESCE(sum(GREATEST(COALESCE(anterior, 0) - nova, 0)), 0) AS a_menos
       FROM ev GROUP BY tipo`,
    [usuarioId, inicio, fim],
  );
  return rows;
}

/** Erros da pessoa nas auditorias em que atuou, mais as divergências de cada uma (contexto). */
export async function errosPorAuditoria(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `WITH ev AS (${EVENTOS}),
     minhas AS (
       SELECT DISTINCT a.id, a.numero, l.nome_loja, l.codigo_loja,
              COALESCE(a.finalizada_em, a.data_prevista::timestamptz) AS ordem
         FROM auditoria_participantes ap
         JOIN auditorias a ON a.id = ap.auditoria_id
         JOIN lojas l ON l.id = a.loja_id
        WHERE ap.usuario_id = $1 AND ap.ativo AND ap.papel = 'AUDITOR'
          AND (a.data_prevista BETWEEN $2 AND $3
               OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3))
     )
     SELECT m.id, m.numero, m.nome_loja, m.codigo_loja,
            count(*) FILTER (WHERE ev.tipo = 'estorno')                    AS estornos,
            count(*) FILTER (WHERE ev.tipo LIKE 'nao\\_%')                 AS nao_encontrados,
            count(*) FILTER (WHERE ev.tipo = 'ajuste')                     AS ajustes,
            COALESCE((SELECT count(*) FROM auditoria_itens_resultado r
                       WHERE r.auditoria_id = m.id
                         AND r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')), 0) AS divergencias
       FROM minhas m
       LEFT JOIN ev ON ev.auditoria_id = m.id
      GROUP BY m.id, m.numero, m.nome_loja, m.codigo_loja, m.ordem
      ORDER BY m.ordem DESC`,
    [usuarioId, inicio, fim],
  );
  return rows;
}

/** Divergências das auditorias em que a pessoa atuou (da auditoria, não só dela). */
export async function divergenciasDasAuditorias(usuarioId, { inicio, fim }, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT count(*) FILTER (WHERE r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')) AS total,
            count(*) FILTER (WHERE r.classificacao = 'FALTA')   AS faltas,
            count(*) FILTER (WHERE r.classificacao = 'SOBRA')   AS sobras,
            count(*) FILTER (WHERE r.criticidade_codigo = 'CRITICA'
                              AND r.classificacao NOT IN ('CONFORME', 'CONFORME_APOS_RECONTAGEM')) AS criticas,
            count(DISTINCT r.auditoria_id) AS auditorias
       FROM auditoria_itens_resultado r
      WHERE r.auditoria_id IN (
        SELECT a.id
          FROM auditoria_participantes ap
          JOIN auditorias a ON a.id = ap.auditoria_id
         WHERE ap.usuario_id = $1 AND ap.ativo AND ap.papel = 'AUDITOR'
           AND (a.data_prevista BETWEEN $2 AND $3
                OR (a.finalizada_em IS NOT NULL AND a.finalizada_em::date BETWEEN $2 AND $3)))`,
    [usuarioId, inicio, fim],
  );
  return rows[0];
}

/** Lista dos erros da pessoa, do mais recente para o mais antigo, com produto, setor e auditoria. */
export async function listarErros(usuarioId, { inicio, fim }, { limite = 30, deslocamento = 0, tipo = null } = {}, { client } = {}) {
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `WITH ev AS (${EVENTOS})
     SELECT ev.tipo, ev.ref_id, ev.quando, ev.codigo_lido, ev.quantidade, ev.motivo, ev.anterior, ev.nova,
            a.numero AS auditoria_numero, ar.nome AS setor_nome, ar.codigo AS setor_codigo,
            p.descricao AS produto_nome, p.codigo_produto AS produto_sku
       FROM ev
       JOIN auditorias a ON a.id = ev.auditoria_id
       LEFT JOIN auditoria_areas ar ON ar.id = ev.area_id
       LEFT JOIN produtos p ON p.id = ev.produto_id
      WHERE ($4::text IS NULL OR ($4 = 'nao' AND ev.tipo LIKE 'nao\\_%') OR ev.tipo = $4)
      ORDER BY ev.quando DESC, ev.ref_id DESC
      LIMIT $5 OFFSET $6`,
    [usuarioId, inicio, fim, tipo, limite + 1, deslocamento],
  );
  return rows;
}

/** Contagem de erros por auditor, para a tabela da equipe do gestor. */
export async function errosPorAuditores(usuarioIds, { inicio, fim }, { client } = {}) {
  if (!usuarioIds.length) return [];
  const executor = client ?? pool;
  const { rows } = await executor.query(
    `SELECT u.id AS usuario_id,
            (SELECT count(*) FROM auditoria_scans s
              WHERE s.usuario_id = u.id AND s.estorna_scan_id IS NOT NULL
                AND s.registrado_em BETWEEN $2 AND $3) AS estornos,
            (SELECT count(*) FROM auditoria_scans s
              WHERE s.usuario_id = u.id AND s.tipo_entrada <> 'AJUSTE'
                AND (s.status IN ('PRODUTO_NAO_ENCONTRADO', 'DESCARTADO')
                     OR (s.status = 'APLICADO' AND s.resolvido_em IS NOT NULL AND s.estorna_scan_id IS NULL))
                AND s.registrado_em BETWEEN $2 AND $3) AS nao_encontrados,
            (SELECT count(*) FROM auditoria_ajustes_quantidade q
              WHERE q.usuario_id = u.id AND q.created_at BETWEEN $2 AND $3) AS ajustes
       FROM unnest($1::bigint[]) AS u(id)`,
    [usuarioIds, inicio, fim],
  );
  return rows;
}

export default { totaisDeErros, errosPorAuditoria, divergenciasDasAuditorias, listarErros, errosPorAuditores };
