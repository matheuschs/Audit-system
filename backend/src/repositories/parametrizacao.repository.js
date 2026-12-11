import { query } from '../config/database.js';

/** Faixas de criticidade e motivos de divergência. */

// --- criticidade -----------------------------------------------------------

const COLUNAS_FAIXA = `
  id, codigo, nome, cor_hex, base_calculo,
  lower(faixa) AS valor_min, upper(faixa) AS valor_max,
  ordem, exige_justificativa, exige_evidencia, exige_terceira_contagem,
  escopo_tipo, escopo_id, ativo`;

/**
 * Faixas efetivas para um escopo.
 *
 * Uma faixa específica de loja substitui a global de mesmo código; as globais
 * que não foram sobrescritas continuam valendo.
 */
export async function listarCriticidades(
  { lojaId, regionalId, baseCalculo = 'CUSTO' } = {},
  { client } = {},
) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT DISTINCT ON (codigo) ${COLUNAS_FAIXA}
       FROM criticidade_faixas
      WHERE ativo AND base_calculo = $3
        AND (   (escopo_tipo = 'LOJA'     AND escopo_id = $1)
             OR (escopo_tipo = 'REGIONAL' AND escopo_id = $2)
             OR  escopo_tipo = 'GLOBAL')
      ORDER BY codigo,
               CASE escopo_tipo WHEN 'LOJA' THEN 1 WHEN 'REGIONAL' THEN 2 ELSE 3 END`,
    [lojaId ?? null, regionalId ?? null, baseCalculo],
  );

  return rows.sort((a, b) => a.ordem - b.ordem);
}

export async function buscarCriticidadePorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT ${COLUNAS_FAIXA} FROM criticidade_faixas WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function criarCriticidade(dados, { client }) {
  const faixa = montarFaixa(dados.valor_min, dados.valor_max);
  const { rows } = await client.query(
    `INSERT INTO criticidade_faixas
       (codigo, nome, cor_hex, base_calculo, faixa, ordem,
        exige_justificativa, exige_evidencia, exige_terceira_contagem,
        escopo_tipo, escopo_id, created_by, updated_by)
     VALUES ($1,$2,COALESCE($3,'#6D7F96'),COALESCE($4,'CUSTO'),$5::numrange,$6,
             COALESCE($7,FALSE),COALESCE($8,FALSE),COALESCE($9,FALSE),
             COALESCE($10,'GLOBAL'),$11,$12,$12)
     RETURNING ${COLUNAS_FAIXA}`,
    [
      dados.codigo, dados.nome, dados.cor_hex ?? null, dados.base_calculo ?? null,
      faixa, dados.ordem ?? 0, dados.exige_justificativa ?? null,
      dados.exige_evidencia ?? null, dados.exige_terceira_contagem ?? null,
      dados.escopo_tipo ?? null, dados.escopo_id ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0];
}

export async function atualizarCriticidade(id, dados, { client }) {
  const faixa =
    dados.valor_min !== undefined || dados.valor_max !== undefined
      ? montarFaixa(dados.valor_min, dados.valor_max)
      : null;

  const { rows } = await client.query(
    `UPDATE criticidade_faixas SET
        nome    = COALESCE($2, nome),
        cor_hex = COALESCE($3, cor_hex),
        faixa   = COALESCE($4::numrange, faixa),
        ordem   = COALESCE($5, ordem),
        exige_justificativa     = COALESCE($6, exige_justificativa),
        exige_evidencia         = COALESCE($7, exige_evidencia),
        exige_terceira_contagem = COALESCE($8, exige_terceira_contagem),
        ativo      = COALESCE($9, ativo),
        updated_by = $10
      WHERE id = $1
      RETURNING ${COLUNAS_FAIXA}`,
    [
      id, dados.nome ?? null, dados.cor_hex ?? null, faixa, dados.ordem ?? null,
      dados.exige_justificativa ?? null, dados.exige_evidencia ?? null,
      dados.exige_terceira_contagem ?? null, dados.ativo ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0] ?? null;
}

/** numrange semiaberto: o limite superior pertence à faixa seguinte. */
function montarFaixa(min, max) {
  const inicio = Number(min ?? 0);
  return max === null || max === undefined ? `[${inicio},)` : `[${inicio},${Number(max)})`;
}

// --- motivos ---------------------------------------------------------------

export async function listarMotivos({ apenasAtivos = true, tipo } = {}, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, descricao, tipo_aplicavel, categoria,
            exige_observacao, exige_evidencia, ordem, ativo
       FROM motivos_divergencia
      WHERE ($1::boolean IS NOT TRUE OR ativo)
        AND ($2::text IS NULL OR tipo_aplicavel = $2 OR tipo_aplicavel = 'AMBOS')
      ORDER BY ordem, nome`,
    [apenasAtivos, tipo ?? null],
  );
  return rows;
}

export async function buscarMotivoPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, tipo_aplicavel, exige_observacao, exige_evidencia, ativo
       FROM motivos_divergencia WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export async function criarMotivo(dados, { client }) {
  const { rows } = await client.query(
    `INSERT INTO motivos_divergencia
       (codigo, nome, descricao, tipo_aplicavel, categoria,
        exige_observacao, exige_evidencia, ordem, created_by, updated_by)
     VALUES ($1,$2,$3,COALESCE($4,'AMBOS'),$5,COALESCE($6,FALSE),COALESCE($7,FALSE),
             COALESCE($8,0),$9,$9)
     RETURNING id, codigo, nome, descricao, tipo_aplicavel, categoria,
               exige_observacao, exige_evidencia, ordem, ativo`,
    [
      dados.codigo, dados.nome, dados.descricao ?? null, dados.tipo_aplicavel ?? null,
      dados.categoria ?? null, dados.exige_observacao ?? null,
      dados.exige_evidencia ?? null, dados.ordem ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0];
}

export async function atualizarMotivo(id, dados, { client }) {
  const { rows } = await client.query(
    `UPDATE motivos_divergencia SET
        nome = COALESCE($2, nome),
        descricao = COALESCE($3, descricao),
        tipo_aplicavel = COALESCE($4, tipo_aplicavel),
        categoria = COALESCE($5, categoria),
        exige_observacao = COALESCE($6, exige_observacao),
        exige_evidencia = COALESCE($7, exige_evidencia),
        ordem = COALESCE($8, ordem),
        ativo = COALESCE($9, ativo),
        updated_by = $10
      WHERE id = $1
      RETURNING id, codigo, nome, descricao, tipo_aplicavel, categoria,
                exige_observacao, exige_evidencia, ordem, ativo`,
    [
      id, dados.nome ?? null, dados.descricao ?? null, dados.tipo_aplicavel ?? null,
      dados.categoria ?? null, dados.exige_observacao ?? null, dados.exige_evidencia ?? null,
      dados.ordem ?? null, dados.ativo ?? null, dados.autor_id ?? null,
    ],
  );
  return rows[0] ?? null;
}

// --- motivos de devolução/reprovação de etapa -------------------------------

/**
 * Domínio separado de `motivos_divergencia` (ver comentário na migration
 * `1700000025`): explica por que uma ETAPA de aprovação foi devolvida ou
 * reprovada, não por que um ITEM divergiu. `?tipo=DEVOLVIDA|REPROVADA`
 * filtra pela ação escolhida na tela (T32); `AMBOS` sempre aparece.
 */
export async function listarMotivosDevolucao({ apenasAtivos = true, tipo } = {}, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, descricao, aplicavel_a, ordem, ativo
       FROM motivos_devolucao
      WHERE ($1::boolean IS NOT TRUE OR ativo)
        AND ($2::text IS NULL OR aplicavel_a = $2 OR aplicavel_a = 'AMBOS')
      ORDER BY ordem, nome`,
    [apenasAtivos, tipo ?? null],
  );
  return rows;
}

export async function buscarMotivoDevolucaoPorId(id, { client } = {}) {
  const executor = client ?? { query };
  const { rows } = await executor.query(
    `SELECT id, codigo, nome, aplicavel_a, ativo FROM motivos_devolucao WHERE id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

export default {
  listarCriticidades,
  buscarCriticidadePorId,
  criarCriticidade,
  atualizarCriticidade,
  listarMotivos,
  buscarMotivoPorId,
  criarMotivo,
  atualizarMotivo,
  listarMotivosDevolucao,
  buscarMotivoDevolucaoPorId,
};
